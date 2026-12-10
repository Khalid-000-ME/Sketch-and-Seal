// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, externalEuint8, externalEuint16} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {WordBank} from "./WordBank.sol";

/// @title SketchRoom — one draw-and-guess game whose secret word and guess checks live under FHE.
/// @notice Turn flow:
///   Choosing ──chooseWord/autoPick──▶ Building ──buildWord×k──▶ (Normal: PatternPending ──resolvePattern──▶) Drawing
///   Drawing ──all guessed / endTurn after deadline / drawer gone──▶ TurnEnd ──nextTurn──▶ Choosing | GameOver
///
///   * Offers are random encrypted word ids, readable only by the drawer.
///   * The chosen word's chars are built obliviously from the public WordBank (strictVerify):
///     the drawer only submits a public *index* into their encrypted offers, so they cannot cheat.
///   * The length pattern is derived from the encrypted id and publicly decrypted (no drawer trust).
///   * Guesses are (euint16 id, euint8[16] chars). `hit` is publicly decryptable (bool only);
///     `close` (Hamming distance ≤ 1) is decryptable only by the guesser.
///   * Every deadline / keeper function is callable by anyone, so the game can't stall on a keeper.
contract SketchRoom is ZamaEthereumConfig {
    // ───────────────────────────── types ─────────────────────────────
    enum RoomState { Lobby, InGame, GameOver }
    enum TurnState { None, Choosing, Building, PatternPending, Drawing, TurnEnd }

    uint8 public constant MAX_CHARS = 16;
    uint8 public constant MAX_PLAYERS = 20;
    uint64 public constant CHOOSE_TIME = 15;
    uint64 public constant TURN_END_TIME = 5;
    uint16 public constant MAX_GUESSES_PER_TURN = 40;

    struct Settings {
        uint8 maxPlayers; // 2..20
        bytes8 language;
        uint16 drawTime; // 15..240
        uint8 rounds; // 2..10
        uint8 wordChoices; // 1..5
        uint8 hints; // 0..5
        bool hiddenMode; // pattern not published
        bool isPrivate;
        bool onchainVotekick;
    }

    struct Player {
        address wallet;
        address sessionKey;
        uint32 score;
        bool active;
        bool banned;
        uint8 joinRound; // round in which they joined (0 = before game)
        uint32 joinTurn;
    }

    struct PendingGuess {
        uint8 seat;
        ebool hit;
        ebool close;
        uint64 at;
        bool resolved;
        uint32 turnId;
    }

    // ───────────────────────────── storage ─────────────────────────────
    WordBank public immutable bank;
    address public immutable operator; // server role (keeper / off-chain votekick mirror / guest mode)
    address public host;
    Settings public settings;
    RoomState public roomState;
    TurnState public turnState;

    Player[] public players;
    mapping(address => uint8) public seatOf; // seat + 1; resolves wallet or session key

    uint8 public round;
    uint8 public drawerSeat;
    uint32 public turnId;
    uint64 public phaseDeadline;
    uint64 public drawStart;
    uint16 public wordCount;

    // word
    euint16[5] private offerIds;
    bool public rerolled;
    euint16 private wordId;
    euint8[16] private wordChars;
    euint8 private patternIdxEnc;
    uint16 public buildCursor;
    uint8 public wordLen; // public in normal mode after pattern resolves, 0 in hidden
    bytes32 public lengthPattern;
    uint32 public letterMask; // bit i set => position i is a letter (hint candidate)

    // guessing (keyed by turnId so nothing has to be deleted)
    mapping(uint32 => mapping(uint8 => bool)) public guessed;
    mapping(uint32 => mapping(uint8 => uint16)) public guessCount;
    mapping(uint32 => mapping(uint8 => uint64)) public lastGuessAt;
    mapping(uint32 => mapping(uint8 => uint32)) public gained;
    mapping(uint32 => mapping(uint8 => bool)) public drew; // (gameNo<<8 | round) => seat drew
    uint32 public gameNo;
    uint8 public correctCount;
    uint32 public timeFactorSum; // per-mille, for drawer points
    PendingGuess[] public pending;

    // hints
    uint8 public hintsRevealed;
    uint32 public revealedMask;
    mapping(uint32 => mapping(uint8 => uint8)) public revealedChar; // turnId => pos => code
    bool public hintPending;
    uint8 public hintPendingPos;

    // reveal
    bool public wordRevealPending;
    uint16 public lastRevealedWord;

    // votekick (on-chain variant)
    mapping(uint32 => mapping(uint8 => mapping(uint8 => bool))) public kickVote; // epoch => target => voter
    mapping(uint32 => mapping(uint8 => uint8)) public kickVotes;
    uint32 public voteEpoch; // bumped on join/leave → votes reset

    // ───────────────────────────── events ─────────────────────────────
    event Joined(uint8 indexed seat, address wallet, address sessionKey);
    event Left(uint8 indexed seat);
    event SettingsUpdated();
    event GameStarted();
    event ChoosingStarted(uint32 indexed turnId, uint8 indexed drawerSeat, uint64 deadline);
    event WordChosen(uint32 indexed turnId, uint8 index, bool auto_);
    event WordBuilt(uint32 indexed turnId);
    event DrawingStarted(uint32 indexed turnId, uint8 indexed drawerSeat, bytes32 pattern, uint64 deadline);
    event GuessSubmitted(uint256 indexed pendingIdx, uint8 indexed seat, bytes32 hitHandle);
    event GuessResolved(uint256 indexed pendingIdx, uint8 indexed seat, bool hit, uint32 points);
    event HintRequested(uint32 indexed turnId, uint8 pos, bytes32 handle);
    event HintRevealed(uint32 indexed turnId, uint8 pos, uint8 charCode);
    event TurnEnded(uint32 indexed turnId, uint8 indexed drawerSeat, uint32 drawerPoints, bytes32 wordHandle);
    event WordRevealed(uint32 indexed turnId, uint16 wordId);
    event RoundEnded(uint8 round);
    event GameOver();
    event VoteCast(uint8 indexed target, uint8 indexed voter, uint8 votes, uint8 needed);
    event Kicked(uint8 indexed seat, string reason);
    event HostChanged(uint8 indexed seat, address host);

    // ───────────────────────────── modifiers ─────────────────────────────
    modifier onlyHost() {
        require(msg.sender == host || _isHostSession(), "not host");
        _;
    }

    modifier inLobby() {
        require(roomState == RoomState.Lobby, "not lobby");
        _;
    }

    constructor(WordBank bank_, address operator_, address host_, Settings memory s) {
        bank = bank_;
        operator = operator_;
        host = host_;
        _setSettings(s);
    }

    // ───────────────────────────── lobby ─────────────────────────────
    /// @notice Join with your wallet (msg.sender) and authorise an ephemeral session key.
    function join(address sessionKey) external returns (uint8 seat) {
        return _join(msg.sender, sessionKey);
    }

    /// @notice Guest mode (PRD §17): the server's operator key acts as the wallet for a guest.
    function joinFor(address wallet, address sessionKey) external returns (uint8) {
        require(msg.sender == operator, "not operator");
        return _join(wallet, sessionKey);
    }

    function _join(address wallet, address sessionKey) internal returns (uint8 seat) {
        require(roomState != RoomState.GameOver, "over");
        uint8 existing = seatOf[wallet];
        if (existing != 0) {
            Player storage p = players[existing - 1];
            require(!p.banned, "banned");
            require(!p.active, "already in");
            p.active = true;
            _setSessionKey(existing - 1, sessionKey);
            seat = existing - 1;
        } else {
            require(_activeCount() < settings.maxPlayers && players.length < MAX_PLAYERS * 3, "full");
            players.push(Player(wallet, address(0), 0, true, false, round, turnId));
            seat = uint8(players.length - 1);
            seatOf[wallet] = seat + 1;
            _setSessionKey(seat, sessionKey);
        }
        players[seat].joinRound = round;
        players[seat].joinTurn = turnId;
        if (host == address(0)) host = wallet;
        voteEpoch++;
        emit Joined(seat, wallet, sessionKey);
    }

    function _setSessionKey(uint8 seat, address key) internal {
        if (key == address(0)) return;
        uint8 other = seatOf[key];
        require(other == 0 || other == seat + 1, "key in use");
        players[seat].sessionKey = key;
        seatOf[key] = seat + 1;
    }

    function leave() external {
        uint8 seat = _seat(msg.sender);
        _remove(seat, false, "left");
    }

    function updateSettings(Settings calldata s) external onlyHost inLobby {
        _setSettings(s);
        emit SettingsUpdated();
    }

    function startGame() external inLobby {
        require(msg.sender == host || _isHostSession() || msg.sender == operator, "not host");
        require(_activeCount() >= 2, "need 2 players");
        require(bank.isSealed(settings.language), "no word list");
        wordCount = bank.wordCount(settings.language);
        roomState = RoomState.InGame;
        gameNo++;
        round = 1;
        for (uint8 i; i < players.length; i++) {
            players[i].score = 0;
            players[i].joinRound = 0;
        }
        emit GameStarted();
        uint8 first = _nextDrawer(0, true);
        _beginChoosing(first);
    }

    function kick(uint8 seat) external {
        require(msg.sender == host || _isHostSession() || msg.sender == operator, "not host");
        require(seat < players.length && players[seat].active, "bad seat");
        _remove(seat, true, msg.sender == operator ? "vote" : "host");
    }

    // ───────────────────────────── choosing ─────────────────────────────
    function _beginChoosing(uint8 seat) internal {
        turnId++;
        drawerSeat = seat;
        drew[_roundKey()][seat] = true;
        correctCount = 0;
        timeFactorSum = 0;
        hintsRevealed = 0;
        revealedMask = 0;
        hintPending = false;
        wordRevealPending = false;
        rerolled = false;
        wordLen = 0;
        lengthPattern = bytes32(0);
        letterMask = 0;
        buildCursor = 0;
        _drawOffers();
        turnState = TurnState.Choosing;
        phaseDeadline = uint64(block.timestamp) + CHOOSE_TIME;
        emit ChoosingStarted(turnId, seat, phaseDeadline);
    }

    function _drawOffers() internal {
        Player storage d = players[drawerSeat];
        for (uint8 i; i < settings.wordChoices; i++) {
            offerIds[i] = FHE.randEuint16(wordCount);
            FHE.allowThis(offerIds[i]);
            FHE.allow(offerIds[i], d.wallet);
            if (d.sessionKey != address(0)) FHE.allow(offerIds[i], d.sessionKey);
        }
    }

    /// @notice Drawer's offer handles (decryptable only by the drawer).
    function offers() external view returns (euint16[5] memory) {
        return offerIds;
    }

    /// @notice Drawer may re-roll once if two offers decrypted to the same word (PRD §8.6 dedupe).
    function rerollOffers() external {
        require(turnState == TurnState.Choosing && _seat(msg.sender) == drawerSeat && !rerolled, "no");
        rerolled = true;
        _drawOffers();
    }

    function chooseWord(uint8 index) external {
        require(turnState == TurnState.Choosing, "not choosing");
        require(_seat(msg.sender) == drawerSeat, "not drawer");
        require(index < settings.wordChoices, "index");
        _choose(index, false);
    }

    function autoPick() external {
        require(turnState == TurnState.Choosing && block.timestamp > phaseDeadline, "not due");
        _choose(0, true);
    }

    function _choose(uint8 index, bool auto_) internal {
        wordId = offerIds[index];
        FHE.allowThis(wordId);
        Player storage d = players[drawerSeat];
        FHE.allow(wordId, d.wallet);
        if (d.sessionKey != address(0)) FHE.allow(wordId, d.sessionKey);
        euint8 zero = FHE.asEuint8(0);
        FHE.allowThis(zero);
        for (uint8 i; i < MAX_CHARS; i++) wordChars[i] = zero;
        patternIdxEnc = zero;
        turnState = TurnState.Building;
        emit WordChosen(turnId, index, auto_);
    }

    /// @notice Oblivious word build (strictVerify): for words [buildCursor, buildCursor+count) do
    ///         chars = select(wordId == k, charsOf(k), chars). Anyone may call; batched by the keeper.
    function buildWord(uint16 count) external {
        require(turnState == TurnState.Building, "not building");
        uint16 from = buildCursor;
        uint16 to = from + count > wordCount ? wordCount : from + count;
        (bytes32[] memory chars, uint8[] memory lens, uint8[] memory pats) = bank.batch(settings.language, from, to);
        for (uint16 k; k < to - from; k++) {
            ebool m = FHE.eq(wordId, from + k);
            bytes32 packed = chars[k];
            for (uint8 i; i < lens[k]; i++) {
                wordChars[i] = FHE.select(m, FHE.asEuint8(uint8(packed[i])), wordChars[i]);
            }
            if (!settings.hiddenMode) patternIdxEnc = FHE.select(m, FHE.asEuint8(pats[k]), patternIdxEnc);
        }
        // persist intermediate ciphertexts across keeper txs
        for (uint8 i; i < MAX_CHARS; i++) FHE.allowThis(wordChars[i]);
        if (!settings.hiddenMode) FHE.allowThis(patternIdxEnc);
        buildCursor = to;
        if (to == wordCount) _finishBuild();
    }

    function _finishBuild() internal {
        Player storage d = players[drawerSeat];
        for (uint8 i; i < MAX_CHARS; i++) {
            FHE.allowThis(wordChars[i]);
            FHE.allow(wordChars[i], d.wallet);
            if (d.sessionKey != address(0)) FHE.allow(wordChars[i], d.sessionKey);
        }
        emit WordBuilt(turnId);
        if (settings.hiddenMode) {
            _startDrawing();
        } else {
            FHE.allowThis(patternIdxEnc);
            FHE.makePubliclyDecryptable(patternIdxEnc);
            turnState = TurnState.PatternPending;
        }
    }

    function patternHandle() external view returns (bytes32) {
        return FHE.toBytes32(patternIdxEnc);
    }

    /// @notice Keeper posts the public decryption of the pattern index (KMS-signed).
    function resolvePattern(bytes calldata cleartexts, bytes calldata proof) external {
        require(turnState == TurnState.PatternPending, "no pattern pending");
        bytes32[] memory h = new bytes32[](1);
        h[0] = FHE.toBytes32(patternIdxEnc);
        FHE.checkSignatures(h, cleartexts, proof);
        uint8 idx = abi.decode(cleartexts, (uint8));
        bytes32 pat = bank.pattern(settings.language, idx);
        (uint8 len, uint32 mask) = _parsePattern(pat);
        lengthPattern = pat;
        wordLen = len;
        letterMask = mask;
        _startDrawing();
    }

    function _startDrawing() internal {
        turnState = TurnState.Drawing;
        drawStart = uint64(block.timestamp);
        phaseDeadline = drawStart + settings.drawTime;
        emit DrawingStarted(turnId, drawerSeat, lengthPattern, phaseDeadline);
    }

    // ───────────────────────────── guessing ─────────────────────────────
    /// @param encId  list id of the guess, or 0xFFFF if not in the list (never matches)
    /// @param encChars normalized char codes, 0-padded to 16 — always the same layout (no size side channel)
    function guess(externalEuint16 encId, externalEuint8[16] calldata encChars, bytes calldata proof) external returns (uint256 idx) {
        require(turnState == TurnState.Drawing && block.timestamp <= phaseDeadline, "not drawing");
        uint8 seat = _seat(msg.sender);
        require(seat != drawerSeat, "drawer");
        require(_canGuess(seat), "spectating");
        require(!guessed[turnId][seat], "already guessed");
        require(guessCount[turnId][seat] < MAX_GUESSES_PER_TURN, "rate: max");
        require(block.timestamp >= lastGuessAt[turnId][seat] + 1, "rate: 1/s");
        guessCount[turnId][seat]++;
        lastGuessAt[turnId][seat] = uint64(block.timestamp);

        euint16 gid = FHE.fromExternal(encId, proof);
        ebool hit = FHE.eq(gid, wordId);

        // close guess: Hamming distance over the public length (or all 16 in hidden mode)
        uint8 L = settings.hiddenMode ? MAX_CHARS : wordLen;
        euint8 one = FHE.asEuint8(1);
        euint8 zero = FHE.asEuint8(0);
        euint8 dist = zero;
        for (uint8 i; i < L; i++) {
            euint8 c = FHE.fromExternal(encChars[i], proof);
            dist = FHE.add(dist, FHE.select(FHE.ne(c, wordChars[i]), one, zero));
        }
        ebool close = FHE.and(FHE.not(hit), FHE.le(dist, 1));

        FHE.allowThis(hit);
        FHE.makePubliclyDecryptable(hit); // the public learns only whether *this* guess hit
        FHE.allowThis(close);
        FHE.allow(close, msg.sender); // only the guesser learns "close"
        Player storage p = players[seat];
        if (p.wallet != msg.sender) FHE.allow(close, p.wallet);

        pending.push(PendingGuess(seat, hit, close, uint64(block.timestamp), false, turnId));
        idx = pending.length - 1;
        emit GuessSubmitted(idx, seat, FHE.toBytes32(hit));
    }

    function pendingHandles(uint256 idx) external view returns (bytes32 hit, bytes32 close) {
        return (FHE.toBytes32(pending[idx].hit), FHE.toBytes32(pending[idx].close));
    }

    function pendingCount() external view returns (uint256) {
        return pending.length;
    }

    /// @notice Anyone posts the KMS-signed public decryption of `hit`. Points use the guess tx time.
    function resolveGuess(uint256 idx, bytes calldata cleartexts, bytes calldata proof) external {
        PendingGuess storage g = pending[idx];
        require(!g.resolved, "resolved");
        bytes32[] memory h = new bytes32[](1);
        h[0] = FHE.toBytes32(g.hit);
        FHE.checkSignatures(h, cleartexts, proof);
        g.resolved = true;
        bool hit = abi.decode(cleartexts, (bool));
        uint32 pts;
        // A stale verdict (turn already over) is recorded but scores nothing.
        if (hit && g.turnId == turnId && turnState == TurnState.Drawing && !guessed[turnId][g.seat]) {
            guessed[turnId][g.seat] = true;
            uint256 remaining = g.at >= phaseDeadline ? 0 : phaseDeadline - g.at;
            uint256 tf = (remaining * 1000) / settings.drawTime;
            if (tf > 1000) tf = 1000;
            uint256 of_ = correctCount >= 6 ? 400 : 1000 - 100 * uint256(correctCount);
            pts = uint32(50 + (450 * tf * of_ + 500_000) / 1_000_000);
            correctCount++;
            timeFactorSum += uint32(tf);
            players[g.seat].score += pts;
            gained[turnId][g.seat] = pts;
            _grantWord(g.seat);
        }
        emit GuessResolved(idx, g.seat, hit, pts);
        if (turnState == TurnState.Drawing && correctCount > 0 && correctCount >= _eligibleGuessers()) _endTurn();
    }

    function _grantWord(uint8 seat) internal {
        Player storage p = players[seat];
        FHE.allow(wordId, p.wallet);
        if (p.sessionKey != address(0)) FHE.allow(wordId, p.sessionKey);
        for (uint8 i; i < MAX_CHARS; i++) {
            FHE.allow(wordChars[i], p.wallet);
            if (p.sessionKey != address(0)) FHE.allow(wordChars[i], p.sessionKey);
        }
    }

    /// @notice Word handles (only decryptable by the drawer + correct guessers until turn end).
    function wordHandles() external view returns (bytes32 id, bytes32[16] memory chars) {
        id = FHE.toBytes32(wordId);
        for (uint8 i; i < MAX_CHARS; i++) chars[i] = FHE.toBytes32(wordChars[i]);
    }

    // ───────────────────────────── hints ─────────────────────────────
    function nextHintTime() public view returns (uint64) {
        if (settings.hints == 0) return type(uint64).max;
        return drawStart + uint64((uint256(settings.drawTime) * (hintsRevealed + 1)) / (settings.hints + 1));
    }

    function hintAvailable() public view returns (bool) {
        if (turnState != TurnState.Drawing || settings.hiddenMode || hintPending) return false;
        if (hintsRevealed >= settings.hints) return false;
        uint8 letters = _popcount(letterMask);
        if (letters <= 2 || hintsRevealed >= letters - 2) return false; // keep ≥2 letters hidden
        if (block.timestamp + 10 > phaseDeadline) return false; // never in the last 10 s
        return block.timestamp >= nextHintTime();
    }

    /// @notice Pick an unrevealed letter position with prevrandao (the position carries no secret)
    ///         and make that one char publicly decryptable.
    function revealHint() external {
        require(hintAvailable(), "no hint due");
        uint32 candidates = letterMask & ~revealedMask;
        uint8 n = _popcount(candidates);
        uint8 pick = uint8(uint256(keccak256(abi.encode(block.prevrandao, turnId, hintsRevealed))) % n);
        uint8 pos;
        for (uint8 i; i < 32; i++) {
            if (candidates & (uint32(1) << i) != 0) {
                if (pick == 0) { pos = i; break; }
                pick--;
            }
        }
        hintPending = true;
        hintPendingPos = pos;
        FHE.makePubliclyDecryptable(wordChars[pos]);
        emit HintRequested(turnId, pos, FHE.toBytes32(wordChars[pos]));
    }

    function resolveHint(bytes calldata cleartexts, bytes calldata proof) external {
        require(hintPending, "no hint");
        uint8 pos = hintPendingPos;
        bytes32[] memory h = new bytes32[](1);
        h[0] = FHE.toBytes32(wordChars[pos]);
        FHE.checkSignatures(h, cleartexts, proof);
        uint8 code = abi.decode(cleartexts, (uint8));
        hintPending = false;
        hintsRevealed++;
        revealedMask |= uint32(1) << pos;
        revealedChar[turnId][pos] = code;
        emit HintRevealed(turnId, pos, code);
    }

    // ───────────────────────────── turn end ─────────────────────────────
    function endTurn() external {
        bool due = (turnState == TurnState.Drawing && block.timestamp > phaseDeadline);
        // Drawer never submitted / build never finished: anyone may skip after the deadline + grace.
        bool stuck = (turnState == TurnState.Building || turnState == TurnState.PatternPending) &&
            block.timestamp > phaseDeadline + 60;
        require(due || stuck, "not due");
        _endTurn();
    }

    function _endTurn() internal {
        uint32 dpts;
        uint8 others = _eligibleGuessers();
        if (correctCount > 0 && others > 0 && turnState == TurnState.Drawing) {
            uint256 avg = timeFactorSum / correctCount;
            dpts = uint32((uint256(correctCount) * 300 * avg + (uint256(others) * 1000) / 2) / (uint256(others) * 1000)) + 25 * correctCount;
            players[drawerSeat].score += dpts;
            gained[turnId][drawerSeat] = dpts;
        }
        bytes32 wh;
        if (turnState == TurnState.Drawing || turnState == TurnState.PatternPending || turnState == TurnState.Building) {
            FHE.makePubliclyDecryptable(wordId);
            wordRevealPending = true;
            wh = FHE.toBytes32(wordId);
        }
        turnState = TurnState.TurnEnd;
        phaseDeadline = uint64(block.timestamp) + TURN_END_TIME;
        emit TurnEnded(turnId, drawerSeat, dpts, wh);
    }

    function submitWordReveal(bytes calldata cleartexts, bytes calldata proof) external {
        require(wordRevealPending, "nothing to reveal");
        bytes32[] memory h = new bytes32[](1);
        h[0] = FHE.toBytes32(wordId);
        FHE.checkSignatures(h, cleartexts, proof);
        wordRevealPending = false;
        lastRevealedWord = abi.decode(cleartexts, (uint16));
        emit WordRevealed(turnId, lastRevealedWord);
    }

    function nextTurn() external {
        require(turnState == TurnState.TurnEnd && block.timestamp >= phaseDeadline, "not due");
        _advance();
    }

    function _advance() internal {
        uint8 next = _nextDrawer(drawerSeat + 1, false);
        if (next != type(uint8).max) {
            _beginChoosing(next);
            return;
        }
        emit RoundEnded(round);
        if (round >= settings.rounds || _activeCount() < 2) {
            roomState = RoomState.GameOver;
            turnState = TurnState.None;
            emit GameOver();
            return;
        }
        round++;
        uint8 first = _nextDrawer(0, true);
        _beginChoosing(first);
    }

    /// @notice Host (or anyone, once the game is over) resets to the lobby for "Play again".
    function playAgain() external onlyHost {
        require(roomState == RoomState.GameOver, "not over");
        roomState = RoomState.Lobby;
        round = 0;
    }

    // ───────────────────────────── votekick (on-chain variant) ─────────────────────────────
    function voteKick(uint8 target) external {
        require(settings.onchainVotekick, "off-chain votekick");
        uint8 voter = _seat(msg.sender);
        require(target < players.length && players[target].active && target != voter, "bad target");
        require(!kickVote[voteEpoch][target][voter], "voted");
        kickVote[voteEpoch][target][voter] = true;
        uint8 votes = ++kickVotes[voteEpoch][target];
        uint8 needed = (_activeCount() - 1) / 2 + 1;
        emit VoteCast(target, voter, votes, needed);
        if (votes >= needed) _remove(target, true, "vote");
    }

    // ───────────────────────────── views ─────────────────────────────
    function playerCount() external view returns (uint256) {
        return players.length;
    }

    function activeCount() external view returns (uint8) {
        return _activeCount();
    }

    function getSettings() external view returns (Settings memory) {
        return settings;
    }

    // ───────────────────────────── internals ─────────────────────────────
    function _setSettings(Settings memory s) internal {
        require(s.maxPlayers >= 2 && s.maxPlayers <= MAX_PLAYERS, "maxPlayers");
        require(s.drawTime >= 15 && s.drawTime <= 240, "drawTime");
        require(s.rounds >= 2 && s.rounds <= 10, "rounds");
        require(s.wordChoices >= 1 && s.wordChoices <= 5, "wordChoices");
        require(s.hints <= 5, "hints");
        settings = s;
    }

    function _seat(address a) internal view returns (uint8) {
        uint8 s = seatOf[a];
        require(s != 0 && players[s - 1].active, "not a player");
        return s - 1;
    }

    function _isHostSession() internal view returns (bool) {
        uint8 s = seatOf[msg.sender];
        return s != 0 && players[s - 1].wallet == host;
    }

    function _canGuess(uint8 seat) internal view returns (bool) {
        Player storage p = players[seat];
        return p.active && p.joinTurn < turnId;
    }

    function _activeCount() internal view returns (uint8 n) {
        for (uint8 i; i < players.length; i++) if (players[i].active) n++;
    }

    function _eligibleGuessers() internal view returns (uint8 n) {
        for (uint8 i; i < players.length; i++) if (i != drawerSeat && _canGuess(i)) n++;
    }

    /// @dev next active seat ≥ from that hasn't drawn this round and didn't join mid-round.
    function _nextDrawer(uint8 from, bool newRound) internal view returns (uint8) {
        for (uint8 i = from; i < players.length; i++) {
            Player storage p = players[i];
            if (!p.active) continue;
            if (!newRound && drew[_roundKey()][i]) continue;
            if (p.joinRound == round && roomState == RoomState.InGame && p.joinRound != 0 && !newRound) continue;
            return i;
        }
        return type(uint8).max;
    }

    function _remove(uint8 seat, bool ban, string memory reason) internal {
        Player storage p = players[seat];
        require(p.active, "inactive");
        p.active = false;
        if (ban) p.banned = true;
        voteEpoch++;
        if (ban) emit Kicked(seat, reason);
        else emit Left(seat);
        if (p.wallet == host) {
            for (uint8 i; i < players.length; i++) {
                if (players[i].active) {
                    host = players[i].wallet;
                    emit HostChanged(i, host);
                    break;
                }
            }
        }
        if (roomState != RoomState.InGame) return;
        if (seat == drawerSeat && turnState != TurnState.TurnEnd && turnState != TurnState.None) {
            _endTurn();
        } else if (turnState == TurnState.Drawing && correctCount > 0 && correctCount >= _eligibleGuessers()) {
            _endTurn();
        }
    }

    function _parsePattern(bytes32 pat) internal pure returns (uint8 len, uint32 mask) {
        uint8 pos;
        uint256 num;
        for (uint8 i; i < 32; i++) {
            uint8 b = uint8(pat[i]);
            if (b >= 48 && b <= 57) {
                num = num * 10 + (b - 48);
            } else {
                for (uint256 j; j < num; j++) { mask |= uint32(1) << pos; pos++; }
                num = 0;
                if (b == 0) break;
                pos++; // space or hyphen occupies a position
            }
        }
        len = pos;
    }

    function _roundKey() internal view returns (uint32) {
        return (gameNo << 8) | round;
    }

    function _popcount(uint32 x) internal pure returns (uint8 c) {
        while (x != 0) { x &= x - 1; c++; }
    }
}
