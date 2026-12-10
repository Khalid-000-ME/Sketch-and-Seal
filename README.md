# Sketch & Seal

A multiplayer draw-and-guess game. The secret word and the guess checks run under **Zama fhEVM** (fully homomorphic encryption), so nobody can read the word or copy a correct guess. That includes other players, the game server and chain observers.

The game is built from [PRD-Sketch-and-Seal.md](PRD-Sketch-and-Seal.md). The look is original: a "sticker" theme on daisyUI, procedurally drawn seal avatars and a wax-seal logo.

```
┌───────────────┐  Socket.IO (strokes, chat, presence)  ┌──────────────────────┐
│ web (Next.js) │◄─────────────────────────────────────►│ server (Node + TS)    │
│ canvas, chat  │                                       │ rooms, timers, relay, │
│ relayer-sdk   │                                       │ votekick, AFK, keeper │
└──────┬────────┘                                       └──────────┬───────────┘
       │ guess / chooseWord txs (session key)                       │ keeper txs + public decrypts
       ▼                                                            ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│ fhEVM: WordBank (public list) · SketchRoom (encrypted word/guesses/hints/score) │
│        SketchRoomFactory (registry)          → Zama coprocessor + KMS + relayer │
└───────────────────────────────────────────────────────────────────────────────┘
```

## Layout

| Path | What |
|---|---|
| `packages/shared` | Word list (64 words), `normalize()`/char codec, length patterns, scoring formula, socket protocol types, palette. Shared by every other package. |
| `contracts` | `WordBank.sol`, `SketchRoom.sol`, `SketchRoomFactory.sol` and the Hardhat tests in fhEVM mock mode |
| `server` | Socket.IO realtime server: matchmaking, rooms, timers, chat/guess routing, votekick, AFK, reconnect, reports, plus the fhEVM keeper (`src/chain/keeper.ts`) |
| `web` | Next.js 15 + Tailwind 4 + daisyUI 5: landing/avatar, lobby/settings, game (canvas + toolbar, players, chat, top bar), overlays, podium, toasts, plus the fhEVM client modules (`src/fhe`) |

## Run it

```bash
npm install                      # root (workspaces: shared, server, web)
(cd contracts && npm install)    # contracts have their own Hardhat toolchain
```

**On-chain mode (the real thing, on a local fhEVM mock node)**

```bash
npm run chain:node               # terminal 1: Hardhat node with the fhEVM mock coprocessor + relayer (1 s blocks)
npm run chain:deploy             # once per node start: WordBank (sealed list) + registry → packages/shared/deployments/31337.json
npm run dev:server:chain         # terminal 2: CHAIN=fhevm → per-game SketchRoom, keeper, sponsor for burner keys
npm run dev:web                  # terminal 3: http://localhost:3000 (open 2–3 windows / profiles)
```

**Local mode (dev only: the server knows the word)**

```bash
npm run dev:server && npm run dev:web
```

**Tests**

```bash
cd contracts && npm test         # 8 tests, in-process fhEVM mock
npm run test:server              # 3 socket.io e2e tests (local mode) + 1 skipped on-chain test
npm run test:chain               # on-chain e2e: needs chain:node + chain:deploy running
npm run typecheck                # shared + server + web
```

For Sepolia, deploy with `DEPLOYER_PK=… npm run deploy:sepolia` in `contracts/`, then run the server with `CHAIN=fhevm RPC_URL=… OPERATOR_PK=…` and the web app with `NEXT_PUBLIC_RPC_URL=…`. Any chain id other than 31337 switches the server and the browser from the mock instance to `@zama-fhe/relayer-sdk`.

## Live on Sepolia (Zama fhEVM)

| Contract | Address |
|---|---|
| WordBank | [`0x5662eA47a49ce3e6387c504e926d4e1e48b4C840`](https://sepolia.etherscan.io/address/0x5662eA47a49ce3e6387c504e926d4e1e48b4C840) |
| SketchRoomFactory | [`0xAd487AffdaceADCC3b9Fb0658214b2AF32376e83`](https://sepolia.etherscan.io/address/0xAd487AffdaceADCC3b9Fb0658214b2AF32376e83) |

Each game deploys its own `SketchRoom` and registers it in the factory.

Run against Sepolia: put `DEPLOYER_PK`, `OPERATOR_PK`, `RPC_URL` and `NEXT_PUBLIC_RPC_URL` in `.env.sepolia` (gitignored), then:

```
set -a; source .env.sepolia; set +a
CHAIN=fhevm npm run dev -w @sns/server      # game server + keeper on Sepolia
npm run dev:web                             # web client (uses NEXT_PUBLIC_RPC_URL)
SNS_CHAIN_TEST=1 npx tsx --test --test-name-pattern="on-chain turn" server/test/chain.test.ts   # e2e turn on Sepolia
```

Verified on Sepolia (Dec 10, 2026): one full turn runs end to end through the real coprocessor and relayer, in about 5 min with test timeouts. That turn covers encrypted offers, drawer-only decryption, a public length pattern, encrypted guesses with hit/miss verdicts, points and the public reveal. The server never received the correct guess in plaintext.

## How the confidentiality works (contracts)

- **Word offers.** `FHE.randEuint16(64)` picks N encrypted word ids, with ACL for the drawer only. The drawer user-decrypts them and maps them to the public list.
- **strictVerify word build.** The drawer submits only a public *index* into their offers. The keeper then calls `buildWord(32)` twice, which runs `chars = select(wordId == k, charsOf(k), chars)` over the public WordBank. The drawer can't submit fake letters.
- **Length pattern.** The pattern (`"3 5"`, `"1-5"`) comes from the encrypted id the same oblivious way, and is then **publicly decrypted** with a KMS proof (`resolvePattern`). Auto-pick therefore needs nothing from the drawer.
- **Guesses.** Each guess is an `(euint16 id, euint8[16] chars)` pair in one encrypted input, and every guess has the same layout.
  - `hit = eq(id, wordId)` is publicly decryptable, so the public only learns "this guess hit / missed".
  - `close = !hit && hamming ≤ 1` is decryptable **only by the guesser**.
- **Scoring.** Guess points use the **guess tx timestamp**, not the resolve time. The integer formula is identical to `packages/shared/src/scoring.ts`, and the tests assert they match.
- **After a correct guess.** The guesser's wallet and session key are added to the word's ACL.
- **Hints.** The letter position comes from `prevrandao`, then one `wordChars[p]` is made publicly decryptable. At most `letters − 2` hints are given, and none in the last 10 s.
- **Turn end.** `wordId` is made publicly decryptable and `submitWordReveal` emits it.
- **Permissionless keeper functions.** Anyone can call every keeper function: `autoPick`, `buildWord`, `resolvePattern`, `revealHint`/`resolveHint`, `resolveGuess`, `endTurn`, `submitWordReveal`, `nextTurn`.
- **Measured cost.** About 9M HCU per `buildWord(16)`, so batches of 32 stay under the 20M per-tx HCU limit. A batch of 64 reverts with `HCUTransactionLimitExceeded`, which is why the list is capped at 64 words.

## Status: what is real, what is mock, what was cut

**Verified on-chain, end-to-end (local fhEVM mock node, `CHAIN=fhevm`)**

**One full turn** is verified on `SketchRoom` through the real server and UI. Each game is deployed by the server, which seats every player in guest mode via `joinFor` and funds each player's burner session key. The keeper pushes every deadline function and posts KMS-signed public decryptions.

The web client does its own crypto:
- the drawer user-decrypts its encrypted offers and sends `chooseWord`
- guessers encrypt `(id, chars)` and send `guess` from their session key
- a correct guesser user-decrypts the word
- the "close" flag is user-decrypted by the guesser only

Two runs checked this:
- **`npm run test:chain`** uses real socket clients and asserts three things:
  - the server **never receives the correct guess in plaintext**
  - a non-guesser's user-decrypt of the word is **rejected by the ACL**, and so is a non-drawer's decrypt of the offers
  - verdicts, points, the drawer score and the public reveal reach every socket
- **Three headless browsers** played a turn through the real UI. With `SNS_LOG_CHAT=1`, the only plaintext the server received was the wrong guess, sent after its on-chain "wrong" verdict.

**Also tested**
- **Contracts** (8 tests, mock):
  - offer ACL, oblivious build equals the plaintext word, pattern decrypt
  - close / miss / hit guesses, and word ACL before and after a correct guess
  - session-key guesses
  - scoring parity with the TypeScript formula
  - hint limits and no repeated positions
  - hidden mode
  - votekick majority, bans and host migration
  - multi-round play to GameOver, `playAgain`, and factory code-hash registration
- **Local mode** (3 socket e2e tests):
  - matchmaking and autostart, word choice and auto-pick
  - stroke relay, and the guess routing: wrong is public, close is private, correct is hidden, plus the green channel
  - turn end, game over and podium, votekick and reconnect

**Not yet verified**
- **Turn 2 onward through the server binding.** That covers next drawer, round change, on-chain hints reaching clients, and game over/ranking. `test:chain` includes a 2-round full-game test for this. It hasn't passed yet: every run so far was disrupted because the dev machine slept on battery mid-run. The contract-level multi-round test does pass.
- **Sepolia + the live Zama relayer.** No keys or funded wallet were available. The code path is the same; only the instance changes, from `MockFhevmInstance` to relayer-sdk.

> In **local mode the server knows the word**. It is only for UI development. Use `CHAIN=fhevm` for the confidential game.

**Cut or simplified (PRD §3 "mark what you cut")**
- **On-chain word list size.** It is 64 curated words, not 256: one `buildWord(16)` costs about 9M HCU against the 20M per-tx limit. Words are at most 16 chars, not 32.
- **Custom words and "combination" mode** work in local mode only. Starting them on-chain is refused with a message.
- **Per-turn scores** are plaintext on-chain, not `euint32` that is then made public; the PRD notes the inputs are already public.
- **Factory.** It is a code-hash-checked **registry** instead of EIP-1167 clones. ZamaConfig sets up the coprocessor in the constructor, and the room is too large to embed.
- **Players are guests in on-chain mode.** The burner session key acts as the wallet. There is no wallet-connect UI and no main-wallet → session-key signature.
- **Votekick is off-chain** (the PRD default). The server mirrors kicks with the operator's `kick`. The on-chain `voteKick` exists and is tested.
- **AFK.** "Drawer drew nothing for 25 s → skip" applies in local mode only. On-chain, the turn runs to its deadline.
- **Not implemented:**
  - Redis horizontal scaling: rooms are in-memory
  - Postgres for reports: they go to `server/data/reports.jsonl`
  - msgpack framing and delta-encoded points
  - load tests
  - every §21 extension
- **Rate limit test.** The contract's 1-guess/s limit can't be exercised under Hardhat automine; the 40-per-turn limit is enforced in the contract.
