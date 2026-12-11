#[test_only]
module seal_policy::policy_tests;

use sui::test_scenario;

const EWrongIdentity: u64 = 2;
const ENoAccess: u64 = 1;

fun commitment(): vector<u8> {
    let mut c = vector[];
    let mut i = 0;
    while (i < 32) {
        c.push_back(i);
        i = i + 1;
    };
    c
}

#[test]
fun member_with_the_right_identity_is_approved() {
    let member = @0xB;
    let mut scenario = test_scenario::begin(@0xA);
    {
        let commitment = commitment();
        seal_policy::policy::new_policy(commitment, vector[member], scenario.ctx());
    };

    scenario.next_tx(member);
    {
        let policy = scenario.take_shared<seal_policy::policy::EvidencePolicy>();
        seal_policy::policy::seal_approve(commitment(), &policy, scenario.ctx());
        test_scenario::return_shared(policy);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = EWrongIdentity, location = seal_policy::policy)]
fun wrong_identity_is_refused_even_for_a_member() {
    let member = @0xB;
    let mut scenario = test_scenario::begin(@0xA);
    {
        let commitment = commitment();
        seal_policy::policy::new_policy(commitment, vector[member], scenario.ctx());
    };

    scenario.next_tx(member);
    {
        let policy = scenario.take_shared<seal_policy::policy::EvidencePolicy>();
        seal_policy::policy::seal_approve(b"not-the-commitment", &policy, scenario.ctx());
        test_scenario::return_shared(policy);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = ENoAccess, location = seal_policy::policy)]
fun non_member_with_the_right_identity_is_refused() {
    let outsider = @0xC;
    let mut scenario = test_scenario::begin(@0xA);
    {
        let commitment = commitment();
        seal_policy::policy::new_policy(commitment, vector[@0xB], scenario.ctx());
    };

    scenario.next_tx(outsider);
    {
        let policy = scenario.take_shared<seal_policy::policy::EvidencePolicy>();
        seal_policy::policy::seal_approve(commitment(), &policy, scenario.ctx());
        test_scenario::return_shared(policy);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = EWrongIdentity, location = seal_policy::policy)]
fun a_commitment_that_is_not_32_bytes_cannot_be_registered() {
    let mut scenario = test_scenario::begin(@0xA);
    seal_policy::policy::new_policy(b"short", vector[@0xA], scenario.ctx());
    scenario.end();
}
