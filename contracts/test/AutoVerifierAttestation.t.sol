// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { IERC20, ReactiveEventRegistry } from "../src/ReactiveEventRegistry.sol";
import { MockUSDC } from "./MockUSDC.sol";

/// @notice The payload `scripts/auto-verify` builds must be accepted by the registry's own verification
///         logic, digest included — not merely carry the right field names. The constants below are the
///         workflow fixture; `backend/test/auto-verify.test.ts` asserts viem produces (and recovers) the
///         same digest for the same payload, so the two encoders cannot drift apart silently.
contract AutoVerifierAttestationTest is Test {
    string internal constant ATTESTATION_TYPE =
        "EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)";

    address internal constant REGISTRY = 0xE061688Ea455d9b13801F7B52B99407D9514aD62;
    uint256 internal constant ARC_CHAIN_ID = 5042002;

    bytes32 internal constant EVENT_ID = 0x4444444444444444444444444444444444444444444444444444444444444444;
    bytes32 internal constant AGREEMENT_ID = 0xabababababababababababababababababababababababababababababababab;
    bytes32 internal constant EVIDENCE_HASH = 0x1111111111111111111111111111111111111111111111111111111111111111;
    bytes32 internal constant POLICY_HASH = 0x0f3e3ab8abe1a81765ee780e57dce125d05f8ef2796f8b9e69c3bc0565159d25;
    uint32 internal constant MILESTONE_ID = 0;
    uint8 internal constant ACTION_APPROVE = 1;
    uint32 internal constant POLICY_VERSION = 1;
    uint64 internal constant FIXTURE_SEQUENCE = 7;
    uint64 internal constant DEADLINE = 1900000000;

    bytes32 internal constant EXPECTED_DIGEST = 0x0650fbc33c367ca44d416638977c706e2f1f552d2bf82e2bd87d25898de08da1;
    address internal constant FIXTURE_VERIFIER = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
    uint256 internal constant FIXTURE_VERIFIER_KEY = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d;
    bytes internal constant FIXTURE_SIGNATURE =
        hex"5b58734aa590b3db750ccb9e8cc2480b2dd8f90289e6adb631b29e8c406d124641e13be8237ef6b39c81bfff2aff81038030e23524248bfe6703c437631534241b";

    ReactiveEventRegistry internal registry;
    MockUSDC internal usdc;
    address internal payer = address(0xC11E);
    address internal payee = address(0xC047);

    function setUp() public {
        vm.chainId(ARC_CHAIN_ID);
        usdc = new MockUSDC();
        registry = new ReactiveEventRegistry(IERC20(address(usdc)));
        usdc.mint(payer, 1_000e6);
        vm.prank(payer);
        usdc.approve(address(registry), 1_000e6);
    }

    /* ------------------------------------------------------------------ the fixture digest */

    function _fixtureDomainSeparator() internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("ReactiveEventProtocol")),
                keccak256(bytes("1")),
                ARC_CHAIN_ID,
                REGISTRY
            )
        );
    }

    function _fixtureDigest(uint32 policyVersion) internal pure returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(bytes(ATTESTATION_TYPE)),
                EVENT_ID,
                AGREEMENT_ID,
                MILESTONE_ID,
                ACTION_APPROVE,
                EVIDENCE_HASH,
                POLICY_HASH,
                policyVersion,
                FIXTURE_SEQUENCE,
                DEADLINE
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", _fixtureDomainSeparator(), structHash));
    }

    /// The digest the workflow signs is the digest this contract computes for the same payload.
    function testFixtureDigestMatchesTheRegistrysOwnEncoding() public view {
        assertEq(registry.ATTESTATION_TYPEHASH(), keccak256(bytes(ATTESTATION_TYPE)), "typehash drifted");
        assertEq(_fixtureDigest(POLICY_VERSION), EXPECTED_DIGEST, "workflow digest != registry digest");
    }

    /// Recovery, in Solidity, of the signature the workflow's payload builder produces.
    function testFixtureSignatureRecoversToTheVerifier() public pure {
        (uint8 v, bytes32 r, bytes32 s) = _split(FIXTURE_SIGNATURE);
        assertEq(ecrecover(_fixtureDigest(POLICY_VERSION), v, r, s), FIXTURE_VERIFIER);
    }

    /// A signature over another policy version is another digest, so the registry cannot accept it.
    function testAnotherPolicyVersionIsADifferentDigest() public pure {
        (uint8 v, bytes32 r, bytes32 s) = _split(FIXTURE_SIGNATURE);
        assertTrue(_fixtureDigest(POLICY_VERSION + 1) != EXPECTED_DIGEST, "policy version is not bound");
        assertTrue(ecrecover(_fixtureDigest(POLICY_VERSION + 1), v, r, s) != FIXTURE_VERIFIER);
    }

    /* ------------------------------------------------------------------ the settle path */

    function _registerVerified() internal {
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 50_000;
        vm.prank(payer);
        registry.registerAgreement(
            AGREEMENT_ID,
            payee,
            FIXTURE_VERIFIER,
            ReactiveEventRegistry.Policy({
                policyHash: POLICY_HASH,
                policyVersion: POLICY_VERSION,
                termEpochs: 41,
                agreementEnd: uint64(block.timestamp + 10 days),
                flags: 1,
                amounts: amounts
            })
        );
        vm.prank(payee);
        registry.acceptAgreement(AGREEMENT_ID, POLICY_HASH);
        vm.prank(payee);
        registry.openStage(AGREEMENT_ID, MILESTONE_ID);
        vm.prank(payee);
        registry.submitEvidence(AGREEMENT_ID, MILESTONE_ID, EVIDENCE_HASH, uint64(block.timestamp + 60 days));
    }

    /// Same fields, same tuple, same order as the workflow's payload builder — settles exactly once.
    function testRegistrySettlesOnTheWorkflowPayload() public {
        _registerVerified();
        bytes memory signature = _signOver(registry.domainSeparator(), POLICY_VERSION, 2);
        registry.attest(_attestation(2), signature);

        (ReactiveEventRegistry.State state,, bytes32 evidenceHash,,) = registry.stages(AGREEMENT_ID, MILESTONE_ID);
        assertEq(uint8(state), uint8(ReactiveEventRegistry.State.SETTLED));
        assertEq(evidenceHash, EVIDENCE_HASH);
        assertEq(registry.pendingWithdrawals(payee), 50_000);
        assertEq(registry.actionSequence(AGREEMENT_ID), 2);
    }

    function testRegistryRejectsASignatureOverAnotherPolicyVersion() public {
        _registerVerified();
        bytes memory signature = _signOver(registry.domainSeparator(), POLICY_VERSION + 1, 2);
        vm.expectRevert(ReactiveEventRegistry.BadSignature.selector);
        registry.attest(_attestation(2), signature);
    }

    function _signOver(bytes32 domainSeparator, uint32 policyVersion, uint64 sequence)
        internal
        pure
        returns (bytes memory)
    {
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(bytes(ATTESTATION_TYPE)),
                EVENT_ID,
                AGREEMENT_ID,
                MILESTONE_ID,
                ACTION_APPROVE,
                EVIDENCE_HASH,
                POLICY_HASH,
                policyVersion,
                sequence,
                DEADLINE
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(FIXTURE_VERIFIER_KEY, digest);
        return abi.encodePacked(r, s, v);
    }

    function _attestation(uint64 sequence) internal pure returns (ReactiveEventRegistry.Attestation memory) {
        return ReactiveEventRegistry.Attestation({
            eventId: EVENT_ID,
            agreementId: AGREEMENT_ID,
            milestoneId: MILESTONE_ID,
            action: ACTION_APPROVE,
            evidenceHash: EVIDENCE_HASH,
            actionSequence: sequence,
            deadline: DEADLINE
        });
    }

    function _split(bytes memory signature) internal pure returns (uint8 v, bytes32 r, bytes32 s) {
        require(signature.length == 65, "signature must be 65 bytes");
        assembly {
            r := mload(add(signature, 32))
            s := mload(add(signature, 64))
            v := byte(0, mload(add(signature, 96)))
        }
    }
}
