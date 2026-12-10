// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {SketchRoom} from "./SketchRoom.sol";
import {WordBank} from "./WordBank.sol";

/// @title SketchRoomFactory — room registry.
/// @dev PRD §8.2 suggests EIP-1167 clones. Two things block that in v1:
///      (1) ZamaEthereumConfig wires the coprocessor in the constructor, which clones skip;
///      (2) SketchRoom (~23 KB) can't be embedded in another contract under the 24 KB limit.
///      So rooms are deployed directly (server/host sends SketchRoom's initcode) and registered here.
///      Registration checks the runtime code hash against the audited SketchRoom build and that the
///      room points at this registry's WordBank + operator, so a fake room can't be listed.
contract SketchRoomFactory {
    WordBank public immutable bank;
    address public immutable operator;
    bytes32 public immutable roomCodeHash;
    address[] public rooms;
    mapping(address => bool) public isRoom;

    event RoomCreated(address indexed room, address indexed host, bool isPrivate);

    constructor(WordBank bank_, address operator_, bytes32 roomCodeHash_) {
        bank = bank_;
        operator = operator_;
        roomCodeHash = roomCodeHash_;
    }

    function register(SketchRoom room) external {
        address a = address(room);
        require(!isRoom[a], "registered");
        require(a.codehash == roomCodeHash, "unknown code");
        require(address(room.bank()) == address(bank) && room.operator() == operator, "wrong wiring");
        require(msg.sender == room.host() || msg.sender == operator, "not host");
        isRoom[a] = true;
        rooms.push(a);
        (, , , , , , , bool isPrivate, ) = room.settings();
        emit RoomCreated(a, room.host(), isPrivate);
    }

    function roomCount() external view returns (uint256) {
        return rooms.length;
    }
}
