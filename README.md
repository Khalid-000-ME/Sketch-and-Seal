<p align="center">
  <img src="docs/logo.svg" width="96" alt="Sketch & Seal logo">
</p>

<p align="center">
  <img src="docs/banner.png" alt="Sketch & Seal: draw, guess, encrypted. The secret word is sealed on-chain and every guess is checked under FHE with Zama fhEVM." width="100%">
</p>

<h1 align="center">Sketch &amp; Seal</h1>

<p align="center"><b>Draw, guess, encrypted.</b></p>

> **Disclaimer:** This project is not audited, endorsed or operated by Zama. Use at your own risk.

Sketch & Seal is a multiplayer draw-and-guess game. One player draws a secret word while the others race to guess it in chat. The secret word and every guess check live on-chain under **Zama fhEVM**, so nobody can read the word or copy a correct guess: not the other players, not the game server, not anyone watching the chain.

**Live site:** https://sketch-and-seal.vercel.app. If it can't reach the game server, run the full game locally with [Run it locally](#run-it-locally) (it includes playing against bots).

## Proof it runs

Deployed on **Sepolia**:

| Contract | Address |
|---|---|
| `WordBank` | [`0x5662eA47a49ce3e6387c504e926d4e1e48b4C840`](https://sepolia.etherscan.io/address/0x5662eA47a49ce3e6387c504e926d4e1e48b4C840) |
| `SketchRoomFactory` | [`0xAd487AffdaceADCC3b9Fb0658214b2AF32376e83`](https://sepolia.etherscan.io/address/0xAd487AffdaceADCC3b9Fb0658214b2AF32376e83) |
| `SketchRoom` (one game) | [`0x981d32136576959B47Cd940CCB7c23Be76f70D33`](https://sepolia.etherscan.io/address/0x981d32136576959B47Cd940CCB7c23Be76f70D33) |

One complete encrypted turn on Sepolia, start to finish. Every step below can be checked on Etherscan:

| Step | What happened | Transaction |
|---|---|---|
| 1 | Three players seated, each with a burner session key | [`0x2748…4450`](https://sepolia.etherscan.io/tx/0x2748cedfcbb79f4fc1f556e38ef371023d2ce496bb012239056d0afebcd84450) |
| 2 | Game starts; three encrypted word offers are drawn with `FHE.randEuint16` | [`0xbe90…dd6f`](https://sepolia.etherscan.io/tx/0xbe9084aa4f739110e740b685ed435729bc5754a77fcc5b497c6b9cb2a573dd6f) |
| 3 | Drawer picks an offer by index, so the word itself never leaves its ciphertext | [`0x527d…4a05`](https://sepolia.etherscan.io/tx/0x527d7b36e9b440957c1a13d8939dda6b0e4926ebbdd8637ae2ce462d4e234a05) |
| 4 | Encrypted word letters built from the public word bank | [`0x7b4a…b8a3`](https://sepolia.etherscan.io/tx/0x7b4af81bb0faa930b4f5e23ab70c29c5c0be3413ef636dc430dd4e5f5888b8a3) |
| 5 | Length pattern publicly decrypted with a KMS proof; drawing starts | [`0x43bb…38e7`](https://sepolia.etherscan.io/tx/0x43bb3e30f6db7b5854044059d5090ee35aacd6d5905732f865a49788670438e7) |
| 6 | Encrypted guess submitted | [`0x7333…4f72`](https://sepolia.etherscan.io/tx/0x7333cdd49dcd2c83678791707d0abdac0ad24d59f22fc602e098f58842e24f72) |
| 7 | Verdict resolved with a KMS-verified public decryption (a miss) | [`0x4c59…88ed`](https://sepolia.etherscan.io/tx/0x4c59f5d653e2b5277538a96b4bdbb4355f78992e79d8509416902044fd1288ed) |
| 8 | Correct encrypted guess resolved as a hit; points awarded | [`0x2091…73bd`](https://sepolia.etherscan.io/tx/0x20918ba8d0306375a6e3e7007d3ee26c93a9fb7b7a31c674edcedb28f1f473bd) |
| 9 | Last guesser hits; everyone guessed, so the turn ends | [`0x7f76…4b02`](https://sepolia.etherscan.io/tx/0x7f76ef69ed251aee580f8a310e1155152e9c3d684264ad04d0eb43b7bbdc4b02) |
| 10 | Word publicly revealed with a KMS proof | [`0x4e6c…cf98`](https://sepolia.etherscan.io/tx/0x4e6cbc11319105206eafe4e426828346691960239a44014496e66de1003dcf98) |

This turn was played by the end-to-end test [`server/test/chain.test.ts`](server/test/chain.test.ts#L50). The test asserts that the game server never receives the correct guess in plaintext. On this run, the only plaintext the server received was the wrong guess, sent after the chain had marked it as a miss.

## Zama Developer Program, Season 5: Confidential Gaming

| Criterion | How Sketch & Seal meets it | Where to verify |
|---|---|---|
| Built on the Zama Protocol, deployed to Sepolia | Contracts use `@fhevm/solidity` with `ZamaEthereumConfig`; the browser and server use `@zama-fhe/relayer-sdk` | [`SketchRoom.sol`](contracts/contracts/SketchRoom.sol#L20), [`web/src/fhe/client.ts`](web/src/fhe/client.ts#L26), contracts above |
| Confidentiality design: the game breaks if state is public | A public word means anyone (or a bot reading the chain) wins every turn instantly. The word id, its letters and every guess are ciphertexts; the chain only reveals *whether* a guess hit | [`guess()`](contracts/contracts/SketchRoom.sol#L372), [hit made public](contracts/contracts/SketchRoom.sol#L398), [close stays private](contracts/contracts/SketchRoom.sol#L400) |
| Fairness: on-chain randomness, verifiable outcomes | Word offers come from `FHE.randEuint16`, so neither the server nor the drawer chooses what can be offered. Every verdict and reveal is a KMS-signed public decryption checked on-chain | [`randEuint16`](contracts/contracts/SketchRoom.sol#L259), [`resolveGuess`](contracts/contracts/SketchRoom.sol#L418), [`submitWordReveal`](contracts/contracts/SketchRoom.sol#L540) |
| Functionality: a full round played and verified on Sepolia | The ten transactions above are one turn: offers, choice, encrypted guesses, verdicts, scoring and reveal | [Proof it runs](#proof-it-runs) |
| Gameplay and UX: fun and intuitive | Live drawing canvas, chat guessing, hints, likes, votekick, podium. No wallet pop-ups: a burner session key signs in the background | [`web/src/components`](web/src/components) |
| Code quality: tested and documented | 8 contract tests, 3 server tests, and an on-chain end-to-end test that runs against a local mock or Sepolia | [`contracts/test`](contracts/test/SketchRoom.ts), [`server/test`](server/test) |

## How it works

### Architecture

<img src="docs/architecture.svg" alt="Architecture">

There are three parts:

- **Browser.** The Next.js app with the canvas and chat. Its FHE client encrypts guesses and decrypts what this player is allowed to see. A burner session key, created per tab, signs this player's transactions, so there are no wallet prompts during play.
- **Game server.** Relays drawing strokes and chat over Socket.IO, and runs the keeper that moves the on-chain game along. It deploys one `SketchRoom` per game and funds each player's session key. **It never learns the word.**
- **Sepolia + Zama.** `SketchRoom` holds the encrypted state. The Zama coprocessor runs the FHE operations. The relayer and KMS serve user decryptions and sign public decryptions.

```mermaid
flowchart LR
  subgraph Browser
    UI[Web app] --> FC[FHE client]
    SK[Session key] --> FC
  end
  subgraph Server["Game server"]
    RT[Realtime / Socket.IO]
    KP[Keeper]
  end
  subgraph Zama["Sepolia · Zama fhEVM"]
    SR[(SketchRoom)]
    WB[(WordBank)]
    F[(Factory)]
    CP[Coprocessor]
    KMS[Relayer + KMS]
  end
  UI <-->|strokes, chat| RT
  FC -->|encrypted guess| SR
  KP -->|deadlines, decryption proofs| SR
  SR --> CP
  WB --> SR
  F -.->|registry| SR
  KMS -->|user decrypt| FC
  SR -.->|events| RT
```

### What stays encrypted, and who can see it

| Value | Type | Who can decrypt |
|---|---|---|
| Word offers | `euint16[]` | The drawer only |
| Secret word id and letters | `euint16`, `euint8[16]` | The drawer; each player after they guess correctly; everyone at turn end |
| A guess | `euint16` + `euint8[16]` | Nobody; the chain compares it under FHE |
| Did this guess hit? | `ebool` | Public (it's the game's verdict) |
| Is this guess close (one letter off)? | `ebool` | The guesser only |
| Length pattern, e.g. `3 5` | derived ciphertext | Public, via a KMS proof |
| Hint letter | one `euint8` | Public, via a KMS proof |

### One guess, end to end

```mermaid
sequenceDiagram
  participant G as Guesser (browser)
  participant R as SketchRoom
  participant Z as Zama coprocessor
  participant K as Keeper
  participant S as Game server
  G->>G: text fits the length pattern, so hold it as pending
  G->>R: guess(encId, encChars[16], proof)
  R->>Z: hit = eq(id, wordId) · close = hamming ≤ 1
  R-->>R: hit made publicly decryptable, close allowed to guesser
  K->>R: resolveGuess(cleartext, KMS proof)
  R-->>S: GuessResolved(seat, hit, points)
  alt miss
    G->>S: publish the text in chat (now safe)
    G->>G: user-decrypt close → "close!" hint
  else hit
    S-->>G: "X guessed the word!"
    G->>G: user-decrypt the word
  end
```

Any message that could be the answer is never sent to the server as plain text. The client shows it greyed out to the sender only until the chain says "miss". Messages that can't match the length pattern go straight to chat as usual ([`sendChat`](web/src/lib/store.ts)).

### Turn lifecycle

```mermaid
stateDiagram-v2
  [*] --> Lobby
  Lobby --> Choosing: startGame
  Choosing --> Building: chooseWord(index) / autoPick
  Building --> Drawing: buildWord + resolvePattern
  Drawing --> Drawing: guess / resolveGuess / revealHint
  Drawing --> TurnEnd: everyone guessed or deadline
  TurnEnd --> Choosing: nextTurn
  TurnEnd --> GameOver: last turn of last round
  GameOver --> Lobby: playAgain
```

Every deadline function is permissionless: `autoPick`, `buildWord`, `resolvePattern`, `revealHint`, `resolveGuess`, `endTurn`, `submitWordReveal` and `nextTurn` can be called by anyone. If the game's own keeper stops, any player can keep the game moving.

## Zama integration in detail

| What | Why | Where |
|---|---|---|
| `FHE.randEuint16(wordCount)` | Encrypted, unbiased word offers that only the drawer can read | [`SketchRoom.sol#L259`](contracts/contracts/SketchRoom.sol#L259) |
| `FHE.allow` per wallet and session key | Fine-grained ACL: drawer sees offers; a correct guesser gains the word | [`#L261`](contracts/contracts/SketchRoom.sol#L261), [`#L447`](contracts/contracts/SketchRoom.sol#L447) |
| Oblivious word build with `FHE.select` over the public `WordBank` | The drawer submits only an index, so it can't submit fake letters | [`buildWord`](contracts/contracts/SketchRoom.sol#L306) |
| `externalEuint16` / `externalEuint8[16]` with an input proof | One encrypted input per guess, the same layout for every guess | [`guess`](contracts/contracts/SketchRoom.sol#L372) |
| `FHE.eq` + Hamming distance under FHE | Exact-match verdict and a private "close" signal | [`guess`](contracts/contracts/SketchRoom.sol#L372) |
| `FHE.makePubliclyDecryptable` + `FHE.checkSignatures` | KMS-verified public results: verdicts, length pattern, hints, final reveal | [`resolvePattern`](contracts/contracts/SketchRoom.sol#L348), [`revealHint`](contracts/contracts/SketchRoom.sol#L478), [`endTurn`](contracts/contracts/SketchRoom.sol#L511) |
| relayer-sdk `createEncryptedInput` | Guesses are encrypted in the browser | [`encryptGuess`](web/src/fhe/client.ts#L93) |
| relayer-sdk `userDecrypt` (EIP-712 signed by the session key) | Drawer reads its offers; guesser reads "close" and the word | [`userDecrypt`](web/src/fhe/client.ts#L68), [`decryptOffers`](web/src/fhe/client.ts#L107) |
| `SketchRoomFactory` code-hash registry | The lobby lists only rooms running the expected bytecode | [`register`](contracts/contracts/SketchRoomFactory.sol#L29) |

### Contract design notes

- **Scoring uses the guess transaction's timestamp**, not the time the verdict was resolved, so a slow keeper never costs a player points. The integer formula matches [`packages/shared/src/scoring.ts`](packages/shared/src/scoring.ts), and the tests assert parity.
- **Hints** pick a letter position from `prevrandao`, never repeat a position, never reveal more than `letters − 2`, and stop in the last 10 seconds.
- **HCU budget.** Building a word costs about 9M HCU per 16 words of the bank, so `buildWord` runs in batches of 32 to stay within the 20M per-transaction limit.
- **Guest seats.** The server seats players with `joinFor(wallet, sessionKey)` and funds the session key, so a player needs no wallet or ETH to play.

## Run it locally

Requirements: Node 20+.

```bash
npm install
(cd contracts && npm install)
```

**On a local fhEVM node** (mock coprocessor, instant):

```bash
npm run chain:node          # terminal 1: Hardhat node with the fhEVM mock
npm run chain:deploy        # WordBank + factory → 31337.json, then re-exports the ABIs for the mock
npm run dev:server:chain    # terminal 2: game server + keeper (CHAIN=fhevm)
npm run dev:web             # terminal 3: http://localhost:3000
```

`chain:deploy` rewrites `packages/shared/abi/` with a build for the local mock: the fhEVM Hardhat plugin compiles each network's Zama addresses into the bytecode. Run `git checkout packages/shared/abi` before switching to Sepolia.

**On Sepolia** (real Zama coprocessor and relayer). The contracts are already deployed (`packages/shared/deployments/11155111.json`), so you only need a funded operator key. Create `.env.sepolia`:

```bash
OPERATOR_PK=0x...            # server key with ~0.05 Sepolia ETH (each player gets 0.002 for gas, set SNS_FUND_ETH to change); deploys each game room and funds players' session keys
RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
NEXT_PUBLIC_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
```

```bash
set -a; source .env.sepolia; set +a
CHAIN=fhevm npm run dev -w @sns/server   # terminal 1
npm run dev:web                          # terminal 2: http://localhost:3000
```

Any chain other than 31337 switches the server and the browser from the mock to `@zama-fhe/relayer-sdk`'s `SepoliaConfig`. Each on-chain step waits for a Sepolia block, so a game setup takes about a minute and each guess about 15–30 seconds.

**Play against bots** (works on the local node and on Sepolia). With the server and web app running, in another terminal:

```bash
set -a; source .env.sepolia; set +a      # skip on the local node
npm run bots                             # 4 bots; prints an invite link
```

Open the printed link and join: you are seated first, so you draw first, and the game starts 5 seconds after you join. The bots play exactly like the web client: each has its own burner session key, decrypts its own word offers, draws doodles, and sends encrypted guesses that only appear in chat after the contract says “miss”. For a different count, run `cd server && npx tsx scripts/chainbots.ts 2`.

To redeploy the contracts yourself, add a funded `DEPLOYER_PK` and `SEPOLIA_RPC_URL`, then run `(cd contracts && npx hardhat run scripts/deploy.ts --network sepolia && npm run export-abi)`.

**Tests**

```bash
cd contracts && npm test                 # contract tests on the fhEVM mock
npm run test:server                      # socket.io game-flow tests
SNS_CHAIN_TEST=1 npx tsx --test --test-name-pattern="on-chain turn" server/test/chain.test.ts
                                         # one on-chain turn: local node, or Sepolia when RPC_URL points there
npm run typecheck
```

## Repo layout

| Path | Contents |
|---|---|
| [`contracts/`](contracts) | `WordBank.sol`, `SketchRoom.sol`, `SketchRoomFactory.sol`, Hardhat tests, deploy and ABI-export scripts |
| [`packages/shared/`](packages/shared) | Word list, normalization and char codec, scoring, socket protocol types, ABIs, deployment addresses, FHE instance helpers |
| [`server/`](server) | Socket.IO game server ([`room.ts`](server/src/room.ts)), chain binding, room deploy and session-key funding ([`chain/`](server/src/chain)), keeper, tests |
| [`web/`](web) | Next.js 15 + Tailwind 4 + daisyUI 5: landing, lobby, game, canvas engine, FHE client ([`src/fhe`](web/src/fhe)), Zama activity panel |
| [`docs/`](docs) | Architecture diagram and logo |

## Known limitations

- **Gas sponsorship is a testnet convenience.** The server's operator wallet funds each burner session key (0.002 ETH by default) so players never see a wallet pop-up. The browser holds that key, so a player could move the ETH out, and repeated joins could drain the operator wallet. In production the player's own wallet would fund the session key with one confirmation, or a paymaster would pay gas only for `SketchRoom` calls with a per-player cap.
- **Session keys are funded once, at join.** If gas spikes mid-game and a key runs dry, that player's guesses fail with a visible "didn't count" message. The game never stalls: every deadline step (`autoPick`, `endTurn`, `nextTurn`, the reveals) can be called by anyone.
- **The server is not trusted with secrets, but it does run the room.** It relays strokes and chat and pays for keeper transactions. It cannot read the word or guesses, or change a verdict.
- **Not audited.** See the disclaimer at the top.

## What's next

- **Confidential prize pots.** An optional entry stake in a confidential token (ERC-7984), with the pot paid to the top scorer.
- **Bigger, community word packs**, each sealed in its own `WordBank`.
- **Wallet sign-in** alongside guest session keys, so scores follow players across games.
