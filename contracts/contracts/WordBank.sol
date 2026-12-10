// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

/// @title WordBank — public per-language word lists (strictVerify mode, PRD §8.6 "simplification option").
/// @notice Words are public; only *which* word is chosen is secret. Each word is stored as normalized
///         char codes (a–z = 1..26, space = 27, hyphen = 28) packed one per byte into a bytes32,
///         plus an index into a table of distinct public length patterns ("4 3", "1-5", ...).
///         The list length must be a power of two so SketchRoom can use FHE.randEuint16(count).
contract WordBank {
    uint8 public constant MAX_CHARS = 16;

    struct Lang {
        bytes32[] chars;      // packed codes, byte i = char i, 0 = padding
        uint8[] lens;         // chars used
        uint8[] patternOf;    // index into patterns
        bytes32[] patterns;   // ascii patterns, right-padded
        bytes32 listHash;     // hash of the off-chain JSON (version check)
        bool sealed_;
    }

    address public owner;
    mapping(bytes8 => Lang) private langs;

    event WordsAdded(bytes8 indexed lang, uint256 count);
    event LanguageSealed(bytes8 indexed lang, uint256 count, bytes32 listHash);

    constructor() {
        owner = msg.sender;
    }

    function addPatterns(bytes8 lang, bytes32[] calldata pats) external {
        require(msg.sender == owner && !langs[lang].sealed_, "WordBank: locked");
        for (uint256 i; i < pats.length; i++) langs[lang].patterns.push(pats[i]);
    }

    function addWords(bytes8 lang, bytes32[] calldata packed, uint8[] calldata lens, uint8[] calldata patternIdx) external {
        Lang storage L = langs[lang];
        require(msg.sender == owner && !L.sealed_, "WordBank: locked");
        require(packed.length == lens.length && lens.length == patternIdx.length, "WordBank: len");
        for (uint256 i; i < packed.length; i++) {
            require(lens[i] > 0 && lens[i] <= MAX_CHARS, "WordBank: word len");
            require(patternIdx[i] < L.patterns.length, "WordBank: pattern");
            L.chars.push(packed[i]);
            L.lens.push(lens[i]);
            L.patternOf.push(patternIdx[i]);
        }
        emit WordsAdded(lang, packed.length);
    }

    function seal(bytes8 lang, bytes32 hash_) external {
        Lang storage L = langs[lang];
        require(msg.sender == owner && !L.sealed_, "WordBank: locked");
        uint256 n = L.chars.length;
        require(n >= 2 && n <= 1024 && (n & (n - 1)) == 0, "WordBank: count must be pow2");
        L.listHash = hash_;
        L.sealed_ = true;
        emit LanguageSealed(lang, n, hash_);
    }

    function isSealed(bytes8 lang) external view returns (bool) {
        return langs[lang].sealed_;
    }

    function wordCount(bytes8 lang) external view returns (uint16) {
        return uint16(langs[lang].chars.length);
    }

    function listHash(bytes8 lang) external view returns (bytes32) {
        return langs[lang].listHash;
    }

    function wordChars(bytes8 lang, uint16 id) external view returns (bytes32 packed, uint8 len) {
        return (langs[lang].chars[id], langs[lang].lens[id]);
    }

    function patternIndexOf(bytes8 lang, uint16 id) external view returns (uint8) {
        return langs[lang].patternOf[id];
    }

    function pattern(bytes8 lang, uint8 idx) external view returns (bytes32) {
        return langs[lang].patterns[idx];
    }

    function patternCount(bytes8 lang) external view returns (uint256) {
        return langs[lang].patterns.length;
    }

    /// @notice Batch read used by SketchRoom.buildWord (saves external calls).
    function batch(bytes8 lang, uint16 from, uint16 to)
        external
        view
        returns (bytes32[] memory chars, uint8[] memory lens, uint8[] memory patternIdx)
    {
        Lang storage L = langs[lang];
        uint256 n = to - from;
        chars = new bytes32[](n);
        lens = new uint8[](n);
        patternIdx = new uint8[](n);
        for (uint256 i; i < n; i++) {
            chars[i] = L.chars[from + i];
            lens[i] = L.lens[from + i];
            patternIdx[i] = L.patternOf[from + i];
        }
    }
}
