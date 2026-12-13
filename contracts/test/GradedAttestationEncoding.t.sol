// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Test } from "forge-std/Test.sol";
import { IERC20, ReactiveEventRegistry } from "../src/ReactiveEventRegistry.sol";
import { MockUSDC } from "./MockUSDC.sol";

/// @notice The graded payload the juror signs is pinned across languages, not just by field name. The
///         signature below was produced by viem (`hashTypedData` / `signTypedData`) over
///         `GradedEventAttestation` for the fixture in `testSettlesOnAViemSignedGradedPayload`, against
///         this registry's address and chain id; `backend/src/juror/attest.ts` builds the same typed
///         data. If this contract's encoder and the juror's ever disagree, the signature recovers to a
///         different address and this test fails — instead of a graded settlement reverting in
///         production with no explanation.
///
///         Fixture: chainId 5042002, registry `0x2e234DAe75C793f67A35089C9d99245E1C58470b`.
///         viem: typeStringHash `0xeae1b35c7153735ab254b2adfc21e470d28ecf8c642b9a5d213264f0047ec4d7`,
///         digest `0xe61cf0ab0b003014f3d0a0b0b6ce95c55c9e2db3391ebc8fe653457efc4dfdc7`,
///         signer `0x1f93554A62281d436A6DF086Ee603aB38A6061e3`.
///         If the address assertion trips, the fixture has to be re-signed against the new address.
contract GradedAttestationEncodingTest is Test {
    address internal constant SIGNER = 0x1f93554A62281d436A6DF086Ee603aB38A6061e3;
    address internal constant REGISTRY = 0x2e234DAe75C793f67A35089C9d99245E1C58470b;
    bytes32 internal constant AGREEMENT = 0xabababababababababababababababababababababababababababababababab;
    bytes32 internal constant POLICY_HASH = 0x2222222222222222222222222222222222222222222222222222222222222222;
    bytes32 internal constant EVIDENCE_HASH = 0x1111111111111111111111111111111111111111111111111111111111111111;
    bytes32 internal constant VERDICT_HASH = 0x3333333333333333333333333333333333333333333333333333333333333333;

    bytes internal constant VIEM_SIGNATURE =
        hex"04dab0290489868eb41ea95ff0b6874099549a53be010cd4daf5630f53d8bdac7d1121b42d544eeeac9d8351376bf6760022bdcf13918a479d92532f8d27d0861b";

    /// Deploys in the order the fixture was signed against, so the domain separator matches.
    function _deploy() internal returns (ReactiveEventRegistry registry, MockUSDC usdc) {
        vm.chainId(5042002);
        usdc = new MockUSDC();
        registry = new ReactiveEventRegistry(IERC20(address(usdc)));
        assertEq(
            address(registry), REGISTRY, "registry address drifted: re-sign the viem fixture against the new address"
        );
    }

    function testSettlesOnAViemSignedGradedPayload() public {
        (ReactiveEventRegistry registry, MockUSDC usdc) = _deploy();

        address payer = address(0xC11E);
        address payee = address(0xC047);
        usdc.mint(payer, 1_000e6);
        vm.startPrank(payer);
        usdc.approve(address(registry), 1_000e6);
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1_000e6;
        registry.registerAgreement(
            AGREEMENT,
            payee,
            SIGNER,
            ReactiveEventRegistry.Policy({
                policyHash: POLICY_HASH,
                policyVersion: 1,
                termEpochs: 53,
                agreementEnd: uint64(block.timestamp + 10 days),
                flags: 1,
                amounts: amounts
            })
        );
        vm.stopPrank();

        vm.prank(payee);
        registry.acceptAgreement(AGREEMENT, POLICY_HASH);
        vm.startPrank(payee);
        registry.openStage(AGREEMENT, 0);
        registry.submitEvidence(AGREEMENT, 0, EVIDENCE_HASH, uint64(block.timestamp + 40 days));
        vm.stopPrank();

        // The fixture signs actionSequence 7; `actionSequence` is slot 3 of the registry's storage.
        vm.store(address(registry), keccak256(abi.encode(AGREEMENT, uint256(3))), bytes32(uint256(6)));
        assertEq(registry.nextSequence(AGREEMENT), 7);

        ReactiveEventRegistry.GradedAttestation memory att = ReactiveEventRegistry.GradedAttestation({
            eventId: 0x4444444444444444444444444444444444444444444444444444444444444444,
            agreementId: AGREEMENT,
            milestoneId: 0,
            action: registry.ACTION_APPROVE(),
            evidenceHash: EVIDENCE_HASH,
            actionSequence: 7,
            deadline: 1900000000,
            releaseBps: 8500,
            verdictHash: VERDICT_HASH
        });

        registry.attestGraded(att, VIEM_SIGNATURE);

        assertEq(registry.pendingWithdrawals(payee), 850e6, "the juror's 85% verdict settles at 85%");
        assertEq(registry.pendingWithdrawals(payer), 150e6);
    }
}
