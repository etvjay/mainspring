export declare const REACTIVE_EVENT_REGISTRY_ABI: readonly [{
    readonly type: "constructor";
    readonly inputs: readonly [{
        readonly name: "_usdc";
        readonly type: "address";
        readonly internalType: "contract IERC20";
    }];
    readonly stateMutability: "nonpayable";
}, {
    readonly type: "function";
    readonly name: "ACTION_APPROVE";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "uint8";
        readonly internalType: "uint8";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "ACTION_REJECT";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "uint8";
        readonly internalType: "uint8";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "ATTESTATION_TYPEHASH";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "DISPUTE_TAIL";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "uint64";
        readonly internalType: "uint64";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "FLAG_RELEASE_ON_APPROVAL";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "uint8";
        readonly internalType: "uint8";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "MAX_STAGES";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "uint32";
        readonly internalType: "uint32";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "MAX_TERM_EPOCHS";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "uint32";
        readonly internalType: "uint32";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "actionSequence";
    readonly inputs: readonly [{
        readonly name: "";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "uint64";
        readonly internalType: "uint64";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "agreements";
    readonly inputs: readonly [{
        readonly name: "";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }];
    readonly outputs: readonly [{
        readonly name: "payer";
        readonly type: "address";
        readonly internalType: "address";
    }, {
        readonly name: "payee";
        readonly type: "address";
        readonly internalType: "address";
    }, {
        readonly name: "verifier";
        readonly type: "address";
        readonly internalType: "address";
    }, {
        readonly name: "policyHash";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }, {
        readonly name: "policyVersion";
        readonly type: "uint32";
        readonly internalType: "uint32";
    }, {
        readonly name: "stageCount";
        readonly type: "uint32";
        readonly internalType: "uint32";
    }, {
        readonly name: "termEpochs";
        readonly type: "uint32";
        readonly internalType: "uint32";
    }, {
        readonly name: "agreementEnd";
        readonly type: "uint64";
        readonly internalType: "uint64";
    }, {
        readonly name: "createdAt";
        readonly type: "uint64";
        readonly internalType: "uint64";
    }, {
        readonly name: "flags";
        readonly type: "uint8";
        readonly internalType: "uint8";
    }, {
        readonly name: "active";
        readonly type: "bool";
        readonly internalType: "bool";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "attest";
    readonly inputs: readonly [{
        readonly name: "att";
        readonly type: "tuple";
        readonly internalType: "struct ReactiveEventRegistry.Attestation";
        readonly components: readonly [{
            readonly name: "eventId";
            readonly type: "bytes32";
            readonly internalType: "bytes32";
        }, {
            readonly name: "agreementId";
            readonly type: "bytes32";
            readonly internalType: "bytes32";
        }, {
            readonly name: "milestoneId";
            readonly type: "uint32";
            readonly internalType: "uint32";
        }, {
            readonly name: "action";
            readonly type: "uint8";
            readonly internalType: "uint8";
        }, {
            readonly name: "evidenceHash";
            readonly type: "bytes32";
            readonly internalType: "bytes32";
        }, {
            readonly name: "actionSequence";
            readonly type: "uint64";
            readonly internalType: "uint64";
        }, {
            readonly name: "deadline";
            readonly type: "uint64";
            readonly internalType: "uint64";
        }];
    }, {
        readonly name: "signature";
        readonly type: "bytes";
        readonly internalType: "bytes";
    }];
    readonly outputs: readonly [];
    readonly stateMutability: "nonpayable";
}, {
    readonly type: "function";
    readonly name: "domainSeparator";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "eventUsed";
    readonly inputs: readonly [{
        readonly name: "";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "bool";
        readonly internalType: "bool";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "nextSequence";
    readonly inputs: readonly [{
        readonly name: "agreementId";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "uint64";
        readonly internalType: "uint64";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "openStage";
    readonly inputs: readonly [{
        readonly name: "agreementId";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }, {
        readonly name: "stageId";
        readonly type: "uint32";
        readonly internalType: "uint32";
    }];
    readonly outputs: readonly [];
    readonly stateMutability: "nonpayable";
}, {
    readonly type: "function";
    readonly name: "owner";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "address";
        readonly internalType: "address";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "pendingWithdrawals";
    readonly inputs: readonly [{
        readonly name: "";
        readonly type: "address";
        readonly internalType: "address";
    }];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "uint256";
        readonly internalType: "uint256";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "registerAgreement";
    readonly inputs: readonly [{
        readonly name: "agreementId";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }, {
        readonly name: "payee";
        readonly type: "address";
        readonly internalType: "address";
    }, {
        readonly name: "verifier";
        readonly type: "address";
        readonly internalType: "address";
    }, {
        readonly name: "policy";
        readonly type: "tuple";
        readonly internalType: "struct ReactiveEventRegistry.Policy";
        readonly components: readonly [{
            readonly name: "policyHash";
            readonly type: "bytes32";
            readonly internalType: "bytes32";
        }, {
            readonly name: "policyVersion";
            readonly type: "uint32";
            readonly internalType: "uint32";
        }, {
            readonly name: "termEpochs";
            readonly type: "uint32";
            readonly internalType: "uint32";
        }, {
            readonly name: "agreementEnd";
            readonly type: "uint64";
            readonly internalType: "uint64";
        }, {
            readonly name: "flags";
            readonly type: "uint8";
            readonly internalType: "uint8";
        }, {
            readonly name: "amounts";
            readonly type: "uint256[]";
            readonly internalType: "uint256[]";
        }];
    }];
    readonly outputs: readonly [];
    readonly stateMutability: "nonpayable";
}, {
    readonly type: "function";
    readonly name: "stages";
    readonly inputs: readonly [{
        readonly name: "";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }, {
        readonly name: "";
        readonly type: "uint32";
        readonly internalType: "uint32";
    }];
    readonly outputs: readonly [{
        readonly name: "state";
        readonly type: "uint8";
        readonly internalType: "enum ReactiveEventRegistry.State";
    }, {
        readonly name: "amount";
        readonly type: "uint256";
        readonly internalType: "uint256";
    }, {
        readonly name: "evidenceHash";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }, {
        readonly name: "evidenceExpiresAt";
        readonly type: "uint64";
        readonly internalType: "uint64";
    }, {
        readonly name: "submittedAt";
        readonly type: "uint64";
        readonly internalType: "uint64";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "submitEvidence";
    readonly inputs: readonly [{
        readonly name: "agreementId";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }, {
        readonly name: "stageId";
        readonly type: "uint32";
        readonly internalType: "uint32";
    }, {
        readonly name: "evidenceHash";
        readonly type: "bytes32";
        readonly internalType: "bytes32";
    }, {
        readonly name: "evidenceExpiresAt";
        readonly type: "uint64";
        readonly internalType: "uint64";
    }];
    readonly outputs: readonly [];
    readonly stateMutability: "nonpayable";
}, {
    readonly type: "function";
    readonly name: "usdc";
    readonly inputs: readonly [];
    readonly outputs: readonly [{
        readonly name: "";
        readonly type: "address";
        readonly internalType: "contract IERC20";
    }];
    readonly stateMutability: "view";
}, {
    readonly type: "function";
    readonly name: "withdraw";
    readonly inputs: readonly [];
    readonly outputs: readonly [];
    readonly stateMutability: "nonpayable";
}, {
    readonly type: "event";
    readonly name: "AgreementRegistered";
    readonly inputs: readonly [{
        readonly name: "agreementId";
        readonly type: "bytes32";
        readonly indexed: true;
        readonly internalType: "bytes32";
    }, {
        readonly name: "payer";
        readonly type: "address";
        readonly indexed: true;
        readonly internalType: "address";
    }, {
        readonly name: "payee";
        readonly type: "address";
        readonly indexed: true;
        readonly internalType: "address";
    }, {
        readonly name: "verifier";
        readonly type: "address";
        readonly indexed: false;
        readonly internalType: "address";
    }, {
        readonly name: "policyHash";
        readonly type: "bytes32";
        readonly indexed: false;
        readonly internalType: "bytes32";
    }, {
        readonly name: "policyVersion";
        readonly type: "uint32";
        readonly indexed: false;
        readonly internalType: "uint32";
    }, {
        readonly name: "stageCount";
        readonly type: "uint32";
        readonly indexed: false;
        readonly internalType: "uint32";
    }, {
        readonly name: "termEpochs";
        readonly type: "uint32";
        readonly indexed: false;
        readonly internalType: "uint32";
    }, {
        readonly name: "agreementEnd";
        readonly type: "uint64";
        readonly indexed: false;
        readonly internalType: "uint64";
    }, {
        readonly name: "flags";
        readonly type: "uint8";
        readonly indexed: false;
        readonly internalType: "uint8";
    }, {
        readonly name: "totalEscrow";
        readonly type: "uint256";
        readonly indexed: false;
        readonly internalType: "uint256";
    }];
    readonly anonymous: false;
}, {
    readonly type: "event";
    readonly name: "EvidenceSubmitted";
    readonly inputs: readonly [{
        readonly name: "agreementId";
        readonly type: "bytes32";
        readonly indexed: true;
        readonly internalType: "bytes32";
    }, {
        readonly name: "stageId";
        readonly type: "uint32";
        readonly indexed: true;
        readonly internalType: "uint32";
    }, {
        readonly name: "evidenceHash";
        readonly type: "bytes32";
        readonly indexed: false;
        readonly internalType: "bytes32";
    }, {
        readonly name: "evidenceExpiresAt";
        readonly type: "uint64";
        readonly indexed: false;
        readonly internalType: "uint64";
    }, {
        readonly name: "actionSequence";
        readonly type: "uint64";
        readonly indexed: false;
        readonly internalType: "uint64";
    }];
    readonly anonymous: false;
}, {
    readonly type: "event";
    readonly name: "ExecutionReceipt";
    readonly inputs: readonly [{
        readonly name: "agreementId";
        readonly type: "bytes32";
        readonly indexed: true;
        readonly internalType: "bytes32";
    }, {
        readonly name: "stageId";
        readonly type: "uint32";
        readonly indexed: true;
        readonly internalType: "uint32";
    }, {
        readonly name: "eventId";
        readonly type: "bytes32";
        readonly indexed: true;
        readonly internalType: "bytes32";
    }, {
        readonly name: "action";
        readonly type: "uint8";
        readonly indexed: false;
        readonly internalType: "uint8";
    }, {
        readonly name: "evidenceHash";
        readonly type: "bytes32";
        readonly indexed: false;
        readonly internalType: "bytes32";
    }, {
        readonly name: "actionSequence";
        readonly type: "uint64";
        readonly indexed: false;
        readonly internalType: "uint64";
    }, {
        readonly name: "timestamp";
        readonly type: "uint64";
        readonly indexed: false;
        readonly internalType: "uint64";
    }];
    readonly anonymous: false;
}, {
    readonly type: "event";
    readonly name: "StageOpened";
    readonly inputs: readonly [{
        readonly name: "agreementId";
        readonly type: "bytes32";
        readonly indexed: true;
        readonly internalType: "bytes32";
    }, {
        readonly name: "stageId";
        readonly type: "uint32";
        readonly indexed: true;
        readonly internalType: "uint32";
    }];
    readonly anonymous: false;
}, {
    readonly type: "event";
    readonly name: "Withdrawal";
    readonly inputs: readonly [{
        readonly name: "to";
        readonly type: "address";
        readonly indexed: true;
        readonly internalType: "address";
    }, {
        readonly name: "amount";
        readonly type: "uint256";
        readonly indexed: false;
        readonly internalType: "uint256";
    }];
    readonly anonymous: false;
}, {
    readonly type: "error";
    readonly name: "BadPolicy";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "BadSequence";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "BadSignature";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "BadState";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "EvidenceExpiryTooShort";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "Expired";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "NotPayee";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "NotVerifier";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "ReusedEvent";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "StaleAttestation";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "TermTooLong";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "TransferFailed";
    readonly inputs: readonly [];
}, {
    readonly type: "error";
    readonly name: "ZeroAmount";
    readonly inputs: readonly [];
}];
