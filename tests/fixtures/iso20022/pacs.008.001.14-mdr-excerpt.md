## 6 pacs.008.001.14

## FIToFICustomerCreditTransferV14

### 6.1 MessageDefinition Functionality

Scope The FinancialInstitutionToFinancialInstitutionCustomerCreditTransfer message is sent by the debtor agent to the creditor agent, directly or through other agents and/or a payment clearing and settlement system. It is used to move funds from a debtor account to a creditor. Usage The FIToFICustomerCreditTransfer message is exchanged between agents and can contain one or more customer credit transfer instructions. The FIToFICustomerCreditTransfer message does not allow for grouping: a CreditTransferTransactionInformation block must be present for each credit transfer transaction. The FIToFICustomerCreditTransfer message can be used in different ways:

- If the instructing agent and the instructed agent wish to use their direct account relationship in the currency of the transfer then the message contains both the funds for the customer transfer(s) as well as the payment details;
- If the instructing agent and the instructed agent have no direct account relationship in the currency of the transfer, or do not wish to use their account relationship, then other (reimbursement) agents will be involved to cover for the customer transfer(s). The FIToFICustomerCreditTransfer contains only the payment details and the instructing agent must cover the customer transfer by sending a FinancialInstitutionCreditTransfer to a reimbursement agent. This payment method is called the Cover method;
- If more than two financial institutions are involved in the payment chain and if the FIToFICustomerCreditTransfer is sent from one financial institution to the next financial institution in the payment chain, then the payment method is called the Serial method. The FIToFICustomerCreditTransfer message can be used in domestic and cross-border scenarios. Outline The FIToFICustomerCreditTransferV14 MessageDefinition is composed of 3 MessageBuildingBlocks: A. GroupHeader Set of characteristics shared by all individual transactions included in the message. B. CreditTransferTransactionInformation Set of elements providing information specific to the individual credit transfer(s). C. SupplementaryData Additional information that cannot be captured in the structured elements and/or any other specific block.

Payments Clearing and Settlement - Maintenance 2025 - 702 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

### 6.2 Structure

Or MessageElement/BuildingBlock<XML Tag> Mult. Type Constr. Page No. Message root <Document> <FIToFICstmrCdtTrf> [1..1] C13, C14, C18, C23, C31, C32, C45, C50, C51, C53 GroupHeader <GrpHdr> [1..1] C49 0 MessageIdentification <MsgId> [1..1] Text 718 CreationDateTime <CreDtTm> [1..1] DateTime 718 ExpiryDateTime <XpryDtTm> [0..1] DateTime 718 BatchBooking <BtchBookg> [0..1] Indicator 718 NumberOfTransactions <NbOfTxs> [1..1] Text 718 ControlSum <CtrlSum> [0..1] Quantity 719 TotalInterbankSettlementAmount <TtlIntrBkSttlmAmt> [0..1] Amount C1, C11 719 InterbankSettlementDate <IntrBkSttlmDt> [0..1] Date 719 SettlementInformation <SttlmInf> [1..1] C22, 719 C24, C41, C42, C43, C44, C47, C48 SettlementMethod <SttlmMtd> [1..1] CodeSet 721 SettlementAccount <SttlmAcct> [0..1] ± C17, 722 C16 ClearingSystem <ClrSys> [0..1] 722 {Or Code <Cd> [1..1] CodeSet 723 Or} Proprietary <Prtry> [1..1] Text 723 InstructingReimbursementAgent <InstgRmbrsmntAgt> [0..1] ± 723 InstructingReimbursementAgentAccount [0..1] ± C17, 724 <InstgRmbrsmntAgtAcct> C16 InstructedReimbursementAgent <InstdRmbrsmntAgt> [0..1] ± 724 InstructedReimbursementAgentAccount [0..1] ± C17, 725 <InstdRmbrsmntAgtAcct> C16 ThirdReimbursementAgent <ThrdRmbrsmntAgt> [0..1] ± 726

Payments Clearing and Settlement - Maintenance 2025 - 703 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement/BuildingBlock<XML Tag> Mult. Type Constr. Page No.

ThirdReimbursementAgentAccount [0..1] ± C17, 726 <ThrdRmbrsmntAgtAcct> C16 PaymentTypeInformation <PmtTpInf> [0..1] ± 727 InstructingAgent <InstgAgt> [0..1] ± 728 InstructedAgent <InstdAgt> [0..1] ± 729 CreditTransferTransactionInformation <CdtTrfTxInf> [1..*] C6, C8, 0 C19, C20, C21, C25, C26, C27, C28, C29, C30, C33, C35, C36, C37, C38, C7, C9, C34, C54, C55 PaymentIdentification <PmtId> [1..1] ± C52 739 PaymentTypeInformation <PmtTpInf> [0..1] ± 740 InterbankSettlementAmount <IntrBkSttlmAmt> [1..1] Amount C1, C11 740 InterbankSettlementDate <IntrBkSttlmDt> [0..1] Date 741 SettlementPriority <SttlmPrty> [0..1] CodeSet 741 SettlementTimeIndication <SttlmTmIndctn> [0..1] 741 DebitDateTime <DbtDtTm> [0..1] DateTime 742 CreditDateTime <CdtDtTm> [0..1] DateTime 742 SettlementTimeRequest <SttlmTmReq> [0..1] ± 742 AdditionalDateTime <AddtlDtTm> [0..1] C3 742 AcceptanceDateTime <AccptncDtTm> [0..1] DateTime 743 PoolingAdjustmentDate <PoolgAdjstmntDt> [0..1] Date 743 ExpiryDateTime <XpryDtTm> [0..1] DateTime 743 InstructedAmount <InstdAmt> [0..1] Amount C2, C12 743 ExchangeRate <XchgRate> [0..1] Rate 744 AgreedRate <AgrdRate> [0..1] 744 UnitCurrency <UnitCcy> [0..1] CodeSet C2 744 QuotedCurrency <QtdCcy> [0..1] CodeSet C2 744

Payments Clearing and Settlement - Maintenance 2025 - 704 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement/BuildingBlock<XML Tag> Mult. Type Constr. Page No.

PreAgreedExchangeRate <PreAgrdXchgRate> [1..1] Rate 745 QuotationDateTime <QtnDtTm> [0..1] DateTime 745 QuoteIdentification <QtId> [0..1] IdentifierSet 745 ForeignExchangeAgent <FXAgt> [0..1] ± 745 ChargeBearer <ChrgBr> [1..1] CodeSet 746 ChargesInformation <ChrgsInf> [0..*] 746 Amount <Amt> [1..1] Amount C2, C12 747 Agent <Agt> [1..1] ± 747 Type <Tp> [0..1] 748 {Or Code <Cd> [1..1] CodeSet 748 Or} Proprietary <Prtry> [1..1] ± 748 MandateRelatedInformation <MndtRltdInf> [0..1] ± 749 PaymentSignature <PmtSgntr> [0..1] 749 {Or ILPV4 <ILPV4> [1..1] Text 750 Or} Signature <Sgntr> [1..1] Text 750 PreviousInstructingAgent1 <PrvsInstgAgt1> [0..1] ± 750 PreviousInstructingAgent1Account <PrvsInstgAgt1Acct> [0..1] ± C17, 750 C16 PreviousInstructingAgent2 <PrvsInstgAgt2> [0..1] ± 751 PreviousInstructingAgent2Account <PrvsInstgAgt2Acct> [0..1] ± C17, 752 C16 PreviousInstructingAgent3 <PrvsInstgAgt3> [0..1] ± 753 PreviousInstructingAgent3Account <PrvsInstgAgt3Acct> [0..1] ± C17, 753 C16 InstructingAgent <InstgAgt> [0..1] ± 754 InstructedAgent <InstdAgt> [0..1] ± 755 IntermediaryAgent1 <IntrmyAgt1> [0..1] ± 756 IntermediaryAgent1Account <IntrmyAgt1Acct> [0..1] ± C17, 757 C16 IntermediaryAgent2 <IntrmyAgt2> [0..1] ± 758 IntermediaryAgent2Account <IntrmyAgt2Acct> [0..1] ± C17, 758 C16 IntermediaryAgent3 <IntrmyAgt3> [0..1] ± 759 IntermediaryAgent3Account <IntrmyAgt3Acct> [0..1] ± C17, 760 C16

Payments Clearing and Settlement - Maintenance 2025 - 705 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement/BuildingBlock<XML Tag> Mult. Type Constr. Page No.

UltimateDebtor <UltmtDbtr> [0..1] ± 761 InitiatingParty <InitgPty> [0..1] ± 762 Debtor <Dbtr> [1..1] ± 763 DebtorAccount <DbtrAcct> [0..1] ± C17, 764 C16 DebtorAgent <DbtrAgt> [1..1] ± 765 DebtorAgentAccount <DbtrAgtAcct> [0..1] ± C17, 766 C16 CreditorAgent <CdtrAgt> [1..1] ± 767 CreditorAgentAccount <CdtrAgtAcct> [0..1] ± C17, 767 C16 Creditor <Cdtr> [1..1] ± 768 CreditorAccount <CdtrAcct> [0..1] ± C17, 769 C16 UltimateCreditor <UltmtCdtr> [0..1] ± 770 InstructionForCreditorAgent <InstrForCdtrAgt> [0..*] ± 771 InstructionForNextAgent <InstrForNxtAgt> [0..*] 772 Code <Cd> [0..1] CodeSet 772 InstructionInformation <InstrInf> [0..1] Text 772 Purpose <Purp> [0..1] ± 772 RegulatoryReporting <RgltryRptg> [0..10] ± 773 Tax <Tax> [0..1] 773 Creditor <Cdtr> [0..1] ± 775 Debtor <Dbtr> [0..1] ± 775 UltimateDebtor <UltmtDbtr> [0..1] ± 775 AdministrationZone <AdmstnZone> [0..1] Text 776 ReferenceNumber <RefNb> [0..1] Text 776 Method <Mtd> [0..1] Text 776 TotalTaxableBaseAmount <TtlTaxblBaseAmt> [0..1] Amount C2, C12 776 TotalTaxAmount <TtlTaxAmt> [0..1] Amount C2, C12 777 Date <Dt> [0..1] Date 777 SequenceNumber <SeqNb> [0..1] Quantity 777 Record <Rcrd> [0..*] 777 Type <Tp> [0..1] Text 778

Payments Clearing and Settlement - Maintenance 2025 - 706 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement/BuildingBlock<XML Tag> Mult. Type Constr. Page No.

Category <Ctgy> [0..1] Text 778 CategoryDetails <CtgyDtls> [0..1] Text 778 DebtorStatus <DbtrSts> [0..1] Text 779 CertificateIdentification <CertId> [0..1] Text 779 FormsCode <FrmsCd> [0..1] Text 779 Period <Prd> [0..1] 779 Year <Yr> [0..1] Year 779 Type <Tp> [0..1] CodeSet 779 FromToDate <FrToDt> [0..1] ± 780 TaxAmount <TaxAmt> [0..1] 781 Rate <Rate> [0..1] Rate 781 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 781 TotalAmount <TtlAmt> [0..1] Amount C2, C12 781 Details <Dtls> [0..*] 782 Period <Prd> [0..1] 782 Year <Yr> [0..1] Year 782 Type <Tp> [0..1] CodeSet 783 FromToDate <FrToDt> [0..1] ± 783 Amount <Amt> [1..1] Amount C2, C12 784 AdditionalInformation <AddtlInf> [0..1] Text 784 RelatedRemittanceInformation <RltdRmtInf> [0..10] 784 RemittanceIdentification <RmtId> [0..1] Text 785 RemittanceLocationDetails <RmtLctnDtls> [0..*] 785 Method <Mtd> [1..1] CodeSet 785 ElectronicAddress <ElctrncAdr> [0..1] Text 786 PostalAddress <PstlAdr> [0..1] 786 Name <Nm> [1..1] Text 786 Address <Adr> [1..1] ± 786 RemittanceInformation <RmtInf> [0..1] 787 Unstructured <Ustrd> [0..*] Text 791 Structured <Strd> [0..*] 791

Payments Clearing and Settlement - Maintenance 2025 - 707 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement/BuildingBlock<XML Tag> Mult. Type Constr. Page No.

ReferredDocumentInformation <RfrdDocInf> [0..*] 795 Type <Tp> [0..1] 797 CodeOrProprietary <CdOrPrtry> [1..1] 797 {Or Code <Cd> [1..1] CodeSet 797 Or} Proprietary <Prtry> [1..1] Text 797 Issuer <Issr> [0..1] Text 797 Number <Nb> [0..1] Text 798 RelatedDate <RltdDt> [0..1] 798 Type <Tp> [1..1] 798 {Or Code <Cd> [1..1] CodeSet 798 Or} Proprietary <Prtry> [1..1] Text 798 Date <Dt> [1..1] Date 798 LineDetails <LineDtls> [0..*] 799 Identification <Id> [1..*] 799 Type <Tp> [0..1] 800 CodeOrProprietary <CdOrPrtry> [1..1] 800 {Or Code <Cd> [1..1] CodeSet 800 Or} Proprietary <Prtry> [1..1] Text 800 Issuer <Issr> [0..1] Text 801 Number <Nb> [0..1] Text 801 RelatedDate <RltdDt> [0..1] Date 801 Description <Desc> [0..1] Text 801 Amount <Amt> [0..1] C39 801 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 802 Type <Tp> [1..1] 802 {Or Code <Cd> [1..1] CodeSet 803 Or} Proprietary <Prtry> [1..1] Text 803 Amount <Amt> [1..1] Amount C2, C12 803 AdjustmentAmountAndReason <AdjstmntAmtAndRsn> [0..*] 803 Amount <Amt> [1..1] Amount C2, C12 803 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 804

Payments Clearing and Settlement - Maintenance 2025 - 708 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement/BuildingBlock<XML Tag> Mult. Type Constr. Page No.

Reason <Rsn> [0..1] Text 804 AdditionalInformation <AddtlInf> [0..1] Text 804 ReferredDocumentAmount <RfrdDocAmt> [0..1] C39 804 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 805 Type <Tp> [1..1] 805 {Or Code <Cd> [1..1] CodeSet 806 Or} Proprietary <Prtry> [1..1] Text 806 Amount <Amt> [1..1] Amount C2, C12 806 AdjustmentAmountAndReason <AdjstmntAmtAndRsn> [0..*] 806 Amount <Amt> [1..1] Amount C2, C12 806 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 807 Reason <Rsn> [0..1] Text 807 AdditionalInformation <AddtlInf> [0..1] Text 807 CreditorReferenceInformation <CdtrRefInf> [0..1] 807 Type <Tp> [0..1] 808 CodeOrProprietary <CdOrPrtry> [1..1] 808 {Or Code <Cd> [1..1] CodeSet 808 Or} Proprietary <Prtry> [1..1] Text 808 Issuer <Issr> [0..1] Text 809 Reference <Ref> [0..1] Text 809 Invoicer <Invcr> [0..1] ± 809 Invoicee <Invcee> [0..1] ± 810 TaxRemittance <TaxRmt> [0..1] 811 Creditor <Cdtr> [0..1] ± 813 Debtor <Dbtr> [0..1] ± 813 UltimateDebtor <UltmtDbtr> [0..1] ± 813 AdministrationZone <AdmstnZone> [0..1] Text 814 ReferenceNumber <RefNb> [0..1] Text 814 Method <Mtd> [0..1] Text 814 TotalTaxableBaseAmount <TtlTaxblBaseAmt> [0..1] Amount C2, C12 814 TotalTaxAmount <TtlTaxAmt> [0..1] Amount C2, C12 815

Payments Clearing and Settlement - Maintenance 2025 - 709 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement/BuildingBlock<XML Tag> Mult. Type Constr. Page No.

Date <Dt> [0..1] Date 815 SequenceNumber <SeqNb> [0..1] Quantity 815 Record <Rcrd> [0..*] 815 Type <Tp> [0..1] Text 816 Category <Ctgy> [0..1] Text 816 CategoryDetails <CtgyDtls> [0..1] Text 816 DebtorStatus <DbtrSts> [0..1] Text 817 CertificateIdentification <CertId> [0..1] Text 817 FormsCode <FrmsCd> [0..1] Text 817 Period <Prd> [0..1] 817 Year <Yr> [0..1] Year 817 Type <Tp> [0..1] CodeSet 817 FromToDate <FrToDt> [0..1] ± 818 TaxAmount <TaxAmt> [0..1] 819 Rate <Rate> [0..1] Rate 819 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 819 TotalAmount <TtlAmt> [0..1] Amount C2, C12 819 Details <Dtls> [0..*] 820 Period <Prd> [0..1] 820 Year <Yr> [0..1] Year 820 Type <Tp> [0..1] CodeSet 821 FromToDate <FrToDt> [0..1] ± 821 Amount <Amt> [1..1] Amount C2, C12 822 AdditionalInformation <AddtlInf> [0..1] Text 822 GarnishmentRemittance <GrnshmtRmt> [0..1] 822 Type <Tp> [1..1] 823 CodeOrProprietary <CdOrPrtry> [1..1] 823 {Or Code <Cd> [1..1] CodeSet 824 Or} Proprietary <Prtry> [1..1] Text 824 Issuer <Issr> [0..1] Text 824 Garnishee <Grnshee> [0..1] ± 824

Payments Clearing and Settlement - Maintenance 2025 - 710 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement/BuildingBlock<XML Tag> Mult. Type Constr. Page No.

GarnishmentAdministrator <GrnshmtAdmstr> [0..1] ± 825 ReferenceNumber <RefNb> [0..1] Text 826 Date <Dt> [0..1] Date 827 RemittedAmount <RmtdAmt> [0..1] Amount C2, C12 827 FamilyMedicalInsuranceIndicator <FmlyMdclInsrncInd> [0..1] Indicator 827 EmployeeTerminationIndicator <MplyeeTermntnInd> [0..1] Indicator 827 SecuritiesData <SctiesData> [0..*] 827 UniqueTransactionIdentifier <UnqTxIdr> [1..1] IdentifierSet 828 Amount <Amt> [0..1] Amount C1, C11 828 AdditionalRemittanceInformation <AddtlRmtInf> [0..3] Text 828 SupplementaryData <SplmtryData> [0..*] ± C46 828 SupplementaryData <SplmtryData> [0..*] ± C46 0

### 6.3 Constraints

C1 ActiveCurrency The currency code must be a valid active currency code, not yet withdrawn on the day the message containing the currency is exchanged. Valid active currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and are not yet withdrawn on the day the message containing the Currency is exchanged. C2 ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged. C3 AdditionalDateTimePresenceRule AcceptanceDateTime or PoolingAdjustmentDate or ExpiryDateTime must be present. All can be present. C4 AnyBIC Only a valid Business identifier code is allowed. Business identifier codes for financial or nonfinancial institutions are registered and published by the ISO 9362 Registration Authority in the ISO directory of BICs, and consists of eight (8) or eleven (11) contiguous characters. C5 BICFI Valid BICs for financial institutions are registered and published by the ISO 9362 Registration Authority in the ISO directory of BICs, and consist of eight (8) or eleven (11) contiguous characters.

Payments Clearing and Settlement - Maintenance 2025 - 711 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

C6 ChargeBearerAndChargesInformationRule If ChargeBearer contains DEBT, then ChargesInformation may be present to communicate charges that have been added for (the) InstructedAgent(s). If ChargeBearer contains CRED, then at least one occurrence of ChargesInformation must be present to communicate charges that have been deducted from the InstructedAmount by (the) InstructingAgent(s). If ChargeBearer contains SHAR or SLEV, then ChargesInformation is optional. C7 ChargesAmountGuideline If ChargesInformation is present, then the currency of ChargesInformation/ChargesAmount is recommended to be the same as the currency of InterbankSettlementAmount. C8 ChargesInformationAndInstructedAmountRule If ChargesInformation is present, then InstructedAmount must be present. C9 ChargesInformationGuideline The repetitive ChargesInformation should contain all information on charges amount and which party has taken the charges, separately for each agent along the payment chain. C10 Country The code is checked against the list of country names obtained from the United Nations (ISO 3166, Alpha-2 code). C11 CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. C12 CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. C13 GroupHeaderExpiryDateTimeRule If GroupHeader/ExpiryDateTime is present, then CreditTransferTransactionInformation/ AdditionalDateTime/ExpiryDateTime is not allowed.

On Condition /GroupHeader/ExpiryDateTime is present Following Must be True /CreditTransferTransactionInformation[*]/AdditionalDateTime/ ExpiryDateTime Must be absent

This constraint is defined at the MessageDefinition level. C14 GroupHeaderInterbankSettlementDateRule If GroupHeader/InterbankSettlementDate is present, then CreditTransferTransactionInformation/InterbankSettlementDate is not allowed.

On Condition /GroupHeader/InterbankSettlementDate is present Following Must be True /CreditTransferTransactionInformation[*]/InterbankSettlementDate Must be absent

Payments Clearing and Settlement - Maintenance 2025 - 712 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

This constraint is defined at the MessageDefinition level. C15 IBAN A valid IBAN consists of all three of the following components: Country Code, check digits and BBAN. C16 IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account. C17 IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present. C18 InstructedAgentRule If GroupHeader/InstructedAgent is present, then CreditTransferTransactionInformation/ InstructedAgent is not allowed.

On Condition /GroupHeader/InstructedAgent is present Following Must be True /CreditTransferTransactionInformation[*]/InstructedAgent Must be absent

This constraint is defined at the MessageDefinition level. C19 InstructedAmountAndExchangeRate1Rule If InstructedAmount is present and the currency is different from the currency in InterbankSettlementAmount, then ExchangeRate must be present. C20 InstructedAmountAndExchangeRate2Rule If InstructedAmount is present and the currency is the same as the currency in InterbankSettlementAmount, then ExchangeRate is not allowed. C21 InstructedAmountAndExchangeRate3Rule If InstructedAmount is not present, then ExchangeRate is not allowed. C22 InstructedReimbursementAgentAccountRule If InstructedReimbursementAgentAccount is present, then InstructedReimbursementAgent must be present. C23 InstructingAgentRule If GroupHeader/InstructingAgent is present, then CreditTransferTransactionInformation/ InstructingAgent is not allowed.

On Condition /GroupHeader/InstructingAgent is present Following Must be True /CreditTransferTransactionInformation[*]/InstructingAgent Must be absent

This constraint is defined at the MessageDefinition level. C24 InstructingReimbursementAgentAccountRule If InstructingReimbursementAgentAccount is present, then InstructingReimbursementAgent must be present.

Payments Clearing and Settlement - Maintenance 2025 - 713 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

C25 InstructionForCreditorAgentRule If InstructionForCreditorAgent/Code contains CHQB (PayCreditorByCheque), then CreditorAccount is not allowed. Expression Language: UGRule C26 IntermediaryAgent1AccountRule If IntermediaryAgent1Account is present, then IntermediaryAgent1 must be present. C27 IntermediaryAgent2AccountRule If IntermediaryAgent2Account is present, then IntermediaryAgent2 must be present. C28 IntermediaryAgent2Rule If IntermediaryAgent2 is present, then IntermediaryAgent1 must be present. C29 IntermediaryAgent3AccountRule If IntermediaryAgent3Account is present, then IntermediaryAgent3 must be present. C30 IntermediaryAgent3Rule If IntermediaryAgent3 is present, then IntermediaryAgent2 must be present. C31 NumberOfTransactionsAndCreditTransfersRule GroupHeader/NumberOfTransactions must equal the number of occurrences of CreditTransferTransactionInformation.

Following Must be True /GroupHeader/NumberOfTransactions Must be equal to value 'number of occurrences of CreditTransferTransactionInformation'

This constraint is defined at the MessageDefinition level. C32 PaymentTypeInformationRule If GroupHeader/PaymentTypeInformation is present, then CreditTransferTransactionInformation/PaymentTypeInformation is not allowed.

On Condition /GroupHeader/PaymentTypeInformation is present Following Must be True /CreditTransferTransactionInformation[*]/PaymentTypeInformation Must be absent

This constraint is defined at the MessageDefinition level. C33 PreviousInstructingAgent1AccountRule If PreviousInstructingAgent1Account is present, then PreviousInstructingAgent1 must be present. C34 PreviousInstructingAgent1Guideline It is recommended that, when present, PreviousInstructingAgent1 is the closest to the DebtorAgent in the payment chain. C35 PreviousInstructingAgent2AccountRule If PreviousInstructingAgent2Account is present, then PreviousInstructingAgent2 must be present.

Payments Clearing and Settlement - Maintenance 2025 - 714 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

C36 PreviousInstructingAgent2Rule If PreviousInstructingAgent2 is present, then PreviousInstructingAgent1 must be present. C37 PreviousInstructingAgent3AccountRule If PreviousInstructingAgent3Account is present, then PreviousInstructingAgent3 must be present. C38 PreviousInstructingAgent3Rule If PreviousInstructingAgent3 is present, then PreviousInstructingAgent2 must be present. C39 RemittanceAmountAndTypeGuideline If Type/Code is equal to CREN, DUPA or REMI for RemittanceAmountAndType, RemittanceAmountAndType must not be repeated. C40 ReportingCodeAndInformationRule Reporting code or information must be present. Both may be present. C41 SettlementMethodAgentRule If SettlementMethod is equal to INDA or INGA, then ReimbursementAgent(s) and ClearingSystem are not allowed. C42 SettlementMethodClearingRule If SettlementMethod is equal to CLRG, then SettlementAccount and ReimbursementAgent(s) are not allowed. C43 SettlementMethodCoverAgentRule If SettlementMethod is equal to COVE, then InstructedReimbursementAgent or InstructingReimbursementAgent must be present. C44 SettlementMethodCoverRule If SettlementMethod is equal to COVE, then SettlementAccount and ClearingSystem are not allowed. C45 SupplementaryDataRule The SupplementaryData building block at message level must not be used to provide additional information about a transaction. The SupplementaryData element at transaction level should be used for that purpose. This constraint is defined at the MessageDefinition level. C46 SupplementaryDataRule This component may not be used without the explicit approval of a SEG and submission to the RA of ISO 20022 compliant structure(s) to be used in the Envelope element. C47 ThirdReimbursementAgentAccountRule If ThirdReimbursementAgentAccount is present, then ThirdReimbursementAgent must be present. C48 ThirdReimbursementAgentRule If ThirdReimbursementAgent is present, then InstructingReimbursementAgent and InstructedReimbursementAgent must both be present.

Payments Clearing and Settlement - Maintenance 2025 - 715 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

C49 TotalInterbankSettlementAmountAndDateRule If TotalInterbankSettlementAmount is present, then InterbankSettlementDate must be present. C50 TotalInterbankSettlementAmountAndSumRule If GroupHeader/TotalInterbankSettlementAmount is present, then it must equal the sum of all occurrences of CreditTransferTransactionInformation/InterbankSettlementAmount.

On Condition /GroupHeader/TotalInterbankSettlementAmount is present Following Must be True /GroupHeader/TotalInterbankSettlementAmount Must be equal to value 'sum of /CreditTransferTransactionInformation/InterbankSettlementAmount'

This constraint is defined at the MessageDefinition level. C51 TotalInterbankSettlementAmountRule If GroupHeader/TotalInterbankSettlementAmount is present, then all occurrences of CreditTransferTransactionInformation/InterbankSettlementAmount must have the same currency as the currency of GroupHeader/TotalInterbankSettlementAmount.

On Condition /GroupHeader/TotalInterbankSettlementAmount is present Following Must be True /CreditTransferTransactionInformation[*]/InterbankSettlementAmount/ attribute::Currency Must be equal to /GroupHeader/ TotalInterbankSettlementAmount/attribute::Currency

This constraint is defined at the MessageDefinition level. C52 TransactionIdentificationPresenceRule TransactionIdentification or UETR must be present. Both may be present C53 TransactionInterbankSettlementDateRule If GroupHeader/InterbankSettlementDate is not present, then CreditTransferTransactionInformation/InterbankSettlementDate must be present.

On Condition /GroupHeader/InterbankSettlementDate is absent Following Must be True /CreditTransferTransactionInformation[*]/InterbankSettlementDate Must be present

This constraint is defined at the MessageDefinition level. C54 UltimateCreditorGuideline UltimateCreditor may only be present if different from Creditor. C55 UltimateDebtorGuideline UltimateDebtor may only be present if different from Debtor.

### 6.4 Message Building Blocks

This chapter describes the MessageBuildingBlocks of this MessageDefinition.

#### 6.4.1 GroupHeader <GrpHdr>

Presence: [1..1] Definition: Set of characteristics shared by all individual transactions included in the message.

Payments Clearing and Settlement - Maintenance 2025 - 716 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Impacted by: C49 "TotalInterbankSettlementAmountAndDateRule" GroupHeader <GrpHdr> contains the following GroupHeader131 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. MessageIdentification <MsgId> [1..1] Text 718 CreationDateTime <CreDtTm> [1..1] DateTime 718 ExpiryDateTime <XpryDtTm> [0..1] DateTime 718 BatchBooking <BtchBookg> [0..1] Indicator 718 NumberOfTransactions <NbOfTxs> [1..1] Text 718 ControlSum <CtrlSum> [0..1] Quantity 719 TotalInterbankSettlementAmount <TtlIntrBkSttlmAmt> [0..1] Amount C1, C11 719 InterbankSettlementDate <IntrBkSttlmDt> [0..1] Date 719 SettlementInformation <SttlmInf> [1..1] C22, 719 C24, C41, C42, C43, C44, C47, C48 SettlementMethod <SttlmMtd> [1..1] CodeSet 721 SettlementAccount <SttlmAcct> [0..1] ± C17, 722 C16 ClearingSystem <ClrSys> [0..1] 722 {Or Code <Cd> [1..1] CodeSet 723 Or} Proprietary <Prtry> [1..1] Text 723 InstructingReimbursementAgent [0..1] ± 723 <InstgRmbrsmntAgt> InstructingReimbursementAgentAccount [0..1] ± C17, 724 <InstgRmbrsmntAgtAcct> C16 InstructedReimbursementAgent <InstdRmbrsmntAgt> [0..1] ± 724 InstructedReimbursementAgentAccount [0..1] ± C17, 725 <InstdRmbrsmntAgtAcct> C16 ThirdReimbursementAgent <ThrdRmbrsmntAgt> [0..1] ± 726 ThirdReimbursementAgentAccount [0..1] ± C17, 726 <ThrdRmbrsmntAgtAcct> C16 PaymentTypeInformation <PmtTpInf> [0..1] ± 727 InstructingAgent <InstgAgt> [0..1] ± 728 InstructedAgent <InstdAgt> [0..1] ± 729

Payments Clearing and Settlement - Maintenance 2025 - 717 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Constraints

- TotalInterbankSettlementAmountAndDateRule If TotalInterbankSettlementAmount is present, then InterbankSettlementDate must be present.

On Condition /TotalInterbankSettlementAmount is present Following Must be True /InterbankSettlementDate Must be present

#### 6.4.1.1 MessageIdentification <MsgId>

Presence: [1..1] Definition: Point to point reference, as assigned by the instructing party, and sent to the next party in the chain to unambiguously identify the message. Usage: The instructing party has to make sure that MessageIdentification is unique per instructed party for a pre-agreed period. Datatype: "Max35Text" on page 1246

#### 6.4.1.2 CreationDateTime <CreDtTm>

Presence: [1..1] Definition: Date and time at which the message was created. Datatype: "ISODateTime" on page 1239

#### 6.4.1.3 ExpiryDateTime <XpryDtTm>

Presence: [0..1] Definition: Date and time on which the payment should be expired if it has not settled. Datatype: "ISODateTime" on page 1239

#### 6.4.1.4 BatchBooking <BtchBookg>

Presence: [0..1] Definition: Identifies whether a single entry per individual transaction or a batch entry for the sum of the amounts of all transactions within the group of a message is requested. Usage: Batch booking is used to request and not order a possible batch booking. Datatype: One of the following values must be used (see "BatchBookingIndicator" on page 1241):

- Meaning When True: Identifies that a batch entry for the sum of the amounts of all transactions in the batch or message is requested.
- Meaning When False: Identifies that a single entry for each of the transactions in the batch or message is requested.

#### 6.4.1.5 NumberOfTransactions <NbOfTxs>

Presence: [1..1] Definition: Number of individual transactions contained in the message. Datatype: "Max15NumericText" on page 1244

Payments Clearing and Settlement - Maintenance 2025 - 718 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

#### 6.4.1.6 ControlSum <CtrlSum>

Presence: [0..1] Definition: Total of all individual amounts included in the message, irrespective of currencies. Datatype: "DecimalNumber" on page 1242

#### 6.4.1.7 TotalInterbankSettlementAmount <TtlIntrBkSttlmAmt>

Presence: [0..1] Definition: Total amount of money moved between the instructing agent and the instructed agent. Impacted by: C1 "ActiveCurrency", C11 "CurrencyAmount" Datatype: "ActiveCurrencyAndAmount" on page 1222

Constraints

- ActiveCurrency The currency code must be a valid active currency code, not yet withdrawn on the day the message containing the currency is exchanged. Valid active currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and are not yet withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot.

#### 6.4.1.8 InterbankSettlementDate <IntrBkSttlmDt>

Presence: [0..1] Definition: Date on which the amount of money ceases to be available to the agent that owes it and when the amount of money becomes available to the agent to which it is due. Datatype: "ISODate" on page 1239

#### 6.4.1.9 SettlementInformation <SttlmInf>

Presence: [1..1] Definition: Specifies the details on how the settlement of the transaction(s) between the instructing agent and the instructed agent is completed. Impacted by: C22 "InstructedReimbursementAgentAccountRule", C24 "InstructingReimbursementAgentAccountRule", C41 "SettlementMethodAgentRule", C42 "SettlementMethodClearingRule", C43 "SettlementMethodCoverAgentRule", C44 "SettlementMethodCoverRule", C47 "ThirdReimbursementAgentAccountRule", C48 "ThirdReimbursementAgentRule"

Payments Clearing and Settlement - Maintenance 2025 - 719 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

SettlementInformation <SttlmInf> contains the following SettlementInstruction15 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. SettlementMethod <SttlmMtd> [1..1] CodeSet 721 SettlementAccount <SttlmAcct> [0..1] ± C17, 722 C16 ClearingSystem <ClrSys> [0..1] 722 {Or Code <Cd> [1..1] CodeSet 723 Or} Proprietary <Prtry> [1..1] Text 723 InstructingReimbursementAgent <InstgRmbrsmntAgt> [0..1] ± 723 InstructingReimbursementAgentAccount [0..1] ± C17, 724 <InstgRmbrsmntAgtAcct> C16 InstructedReimbursementAgent <InstdRmbrsmntAgt> [0..1] ± 724 InstructedReimbursementAgentAccount [0..1] ± C17, 725 <InstdRmbrsmntAgtAcct> C16 ThirdReimbursementAgent <ThrdRmbrsmntAgt> [0..1] ± 726 ThirdReimbursementAgentAccount [0..1] ± C17, 726 <ThrdRmbrsmntAgtAcct> C16

Constraints

- InstructedReimbursementAgentAccountRule If InstructedReimbursementAgentAccount is present, then InstructedReimbursementAgent must be present.

On Condition /InstructedReimbursementAgent is absent Following Must be True /InstructedReimbursementAgentAccount Must be absent

- InstructingReimbursementAgentAccountRule If InstructingReimbursementAgentAccount is present, then InstructingReimbursementAgent must be present.

On Condition /InstructingReimbursementAgent is absent Following Must be True /InstructingReimbursementAgentAccount Must be absent

- SettlementMethodAgentRule If SettlementMethod is equal to INDA or INGA, then ReimbursementAgent(s) and ClearingSystem are not allowed.

On Condition /SettlementMethod is equal to value 'InstructingAgent' Or /SettlementMethod is equal to value 'InstructedAgent' Following Must be True /ClearingSystem Must be absent And /InstructingReimbursementAgent Must be absent And /InstructedReimbursementAgent Must be absent And /ThirdReimbursementAgent Must be absent

Payments Clearing and Settlement - Maintenance 2025 - 720 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

- SettlementMethodClearingRule If SettlementMethod is equal to CLRG, then SettlementAccount and ReimbursementAgent(s) are not allowed.

On Condition /SettlementMethod is equal to value 'ClearingSystem' Following Must be True /SettlementAccount Must be absent And /InstructingReimbursementAgent Must be absent And /InstructedReimbursementAgent Must be absent And /ThirdReimbursementAgent Must be absent

- SettlementMethodCoverAgentRule If SettlementMethod is equal to COVE, then InstructedReimbursementAgent or InstructingReimbursementAgent must be present.

On Condition /SettlementMethod is equal to value 'CoverMethod' Following Must be True /InstructingReimbursementAgent Must be present Or /InstructedReimbursementAgent Must be present

- SettlementMethodCoverRule If SettlementMethod is equal to COVE, then SettlementAccount and ClearingSystem are not allowed.

On Condition /SettlementMethod is equal to value 'CoverMethod' Following Must be True /SettlementAccount Must be absent And /ClearingSystem Must be absent

- ThirdReimbursementAgentAccountRule If ThirdReimbursementAgentAccount is present, then ThirdReimbursementAgent must be present.

On Condition /ThirdReimbursementAgent is absent Following Must be True /ThirdReimbursementAgentAccount Must be absent

- ThirdReimbursementAgentRule If ThirdReimbursementAgent is present, then InstructingReimbursementAgent and InstructedReimbursementAgent must both be present.

On Condition /ThirdReimbursementAgent is present Following Must be True /InstructingReimbursementAgent Must be present And /InstructedReimbursementAgent Must be present

#### 6.4.1.9.1 SettlementMethod <SttlmMtd>

Presence: [1..1] Definition: Method used to settle the (batch of) payment instructions. Datatype: "SettlementMethod1Code" on page 1237

CodeName Name Definition INDA InstructedAgent Settlement is done by the agent instructed to execute a payment instruction.

Payments Clearing and Settlement - Maintenance 2025 - 721 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 CodeName Name Definition INGA InstructingAgent Settlement is done by the agent instructing and forwarding the payment to the next party in the payment chain.

COVE CoverMethod Settlement is done through a cover payment. CLRG ClearingSystem Settlement is done through a payment clearing system.

#### 6.4.1.9.2 SettlementAccount <SttlmAcct>

Presence: [0..1] Definition: A specific purpose account used to post debit and credit entries as a result of the transaction. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline" SettlementAccount <SttlmAcct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.1.9.3 ClearingSystem <ClrSys>

Presence: [0..1] Definition: Specification of a pre-agreed offering between clearing agents or the channel through which the payment instruction is processed.

Payments Clearing and Settlement - Maintenance 2025 - 722 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

ClearingSystem <ClrSys> contains one of the following ClearingSystemIdentification3Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 723 Or} Proprietary <Prtry> [1..1] Text 723

6.4.1.9.3.1 Code <Cd> Presence: [1..1] Definition: Infrastructure through which the payment instruction is processed, as published in an external clearing system identification code list. Datatype: "ExternalCashClearingSystem1Code" on page 1227 6.4.1.9.3.2 Proprietary <Prtry> Presence: [1..1] Definition: Clearing system identification in a proprietary form. Datatype: "Max35Text" on page 1246

#### 6.4.1.9.4 InstructingReimbursementAgent <InstgRmbrsmntAgt>

Presence: [0..1] Definition: Agent through which the instructing agent will reimburse the instructed agent. Usage: If InstructingAgent and InstructedAgent have the same reimbursement agent, then only InstructingReimbursementAgent must be used. InstructingReimbursementAgent <InstgRmbrsmntAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

Payments Clearing and Settlement - Maintenance 2025 - 723 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

#### 6.4.1.9.5 InstructingReimbursementAgentAccount <InstgRmbrsmntAgtAcct>

Presence: [0..1] Definition: Unambiguous identification of the account of the instructing reimbursement agent account at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline" InstructingReimbursementAgentAccount <InstgRmbrsmntAgtAcct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.1.9.6 InstructedReimbursementAgent <InstdRmbrsmntAgt>

Presence: [0..1] Definition: Agent at which the instructed agent will be reimbursed. Usage: If InstructedReimbursementAgent contains a branch of the InstructedAgent, then the party in InstructedAgent will claim reimbursement from that branch/will be paid by that branch. Usage: If InstructingAgent and InstructedAgent have the same reimbursement agent, then only InstructingReimbursementAgent must be used.

Payments Clearing and Settlement - Maintenance 2025 - 724 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

InstructedReimbursementAgent <InstdRmbrsmntAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.1.9.7 InstructedReimbursementAgentAccount <InstdRmbrsmntAgtAcct>

Presence: [0..1] Definition: Unambiguous identification of the account of the instructed reimbursement agent account at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline" InstructedReimbursementAgentAccount <InstdRmbrsmntAgtAcct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Payments Clearing and Settlement - Maintenance 2025 - 725 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.1.9.8 ThirdReimbursementAgent <ThrdRmbrsmntAgt>

Presence: [0..1] Definition: Agent at which the instructed agent will be reimbursed. Usage: If ThirdReimbursementAgent contains a branch of the InstructedAgent, then the party in InstructedAgent will claim reimbursement from that branch/will be paid by that branch. ThirdReimbursementAgent <ThrdRmbrsmntAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.1.9.9 ThirdReimbursementAgentAccount <ThrdRmbrsmntAgtAcct>

Presence: [0..1] Definition: Unambiguous identification of the account of the third reimbursement agent account at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 726 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

ThirdReimbursementAgentAccount <ThrdRmbrsmntAgtAcct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.1.10 PaymentTypeInformation <PmtTpInf>

Presence: [0..1] Definition: Set of elements used to further specify the type of transaction.

Payments Clearing and Settlement - Maintenance 2025 - 727 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

PaymentTypeInformation <PmtTpInf> contains the following elements (see "PaymentTypeInformation28" on page 1203 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. InstructionPriority <InstrPrty> [0..1] CodeSet 1204 ClearingChannel <ClrChanl> [0..1] CodeSet 1204 ServiceLevel <SvcLvl> [0..*] 1204 {Or Code <Cd> [1..1] CodeSet 1205 Or} Proprietary <Prtry> [1..1] Text 1205 LocalInstrument <LclInstrm> [0..1] 1205 {Or Code <Cd> [1..1] CodeSet 1205 Or} Proprietary <Prtry> [1..1] Text 1205 CategoryPurpose <CtgyPurp> [0..1] 1205 {Or Code <Cd> [1..1] CodeSet 1206 Or} Proprietary <Prtry> [1..1] Text 1206

#### 6.4.1.11 InstructingAgent <InstgAgt>

Presence: [0..1] Definition: Agent that instructs the next party in the chain to carry out the (set of) instruction(s). InstructingAgent <InstgAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

Payments Clearing and Settlement - Maintenance 2025 - 728 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

#### 6.4.1.12 InstructedAgent <InstdAgt>

Presence: [0..1] Definition: Agent that is instructed by the previous party in the chain to carry out the (set of) instruction(s). InstructedAgent <InstdAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2 CreditTransferTransactionInformation <CdtTrfTxInf>

Presence: [1..*] Definition: Set of elements providing information specific to the individual credit transfer(s). Impacted by: C6 "ChargeBearerAndChargesInformationRule", C8 "ChargesInformationAndInstructedAmountRule", C19 "InstructedAmountAndExchangeRate1Rule", C20 "InstructedAmountAndExchangeRate2Rule", C21 "InstructedAmountAndExchangeRate3Rule", C25 "InstructionForCreditorAgentRule", C26 "IntermediaryAgent1AccountRule", C27 "IntermediaryAgent2AccountRule", C28 "IntermediaryAgent2Rule", C29 "IntermediaryAgent3AccountRule", C30 "IntermediaryAgent3Rule", C33 "PreviousInstructingAgent1AccountRule", C35 "PreviousInstructingAgent2AccountRule", C36 "PreviousInstructingAgent2Rule", C37 "PreviousInstructingAgent3AccountRule", C38 "PreviousInstructingAgent3Rule", C7 "ChargesAmountGuideline", C9 "ChargesInformationGuideline", C34 "PreviousInstructingAgent1Guideline", C54 "UltimateCreditorGuideline", C55 "UltimateDebtorGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 729 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

CreditTransferTransactionInformation <CdtTrfTxInf> contains the following CreditTransferTransaction73 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. PaymentIdentification <PmtId> [1..1] ± C52 739 PaymentTypeInformation <PmtTpInf> [0..1] ± 740 InterbankSettlementAmount <IntrBkSttlmAmt> [1..1] Amount C1, C11 740 InterbankSettlementDate <IntrBkSttlmDt> [0..1] Date 741 SettlementPriority <SttlmPrty> [0..1] CodeSet 741 SettlementTimeIndication <SttlmTmIndctn> [0..1] 741 DebitDateTime <DbtDtTm> [0..1] DateTime 742 CreditDateTime <CdtDtTm> [0..1] DateTime 742 SettlementTimeRequest <SttlmTmReq> [0..1] ± 742 AdditionalDateTime <AddtlDtTm> [0..1] C3 742 AcceptanceDateTime <AccptncDtTm> [0..1] DateTime 743 PoolingAdjustmentDate <PoolgAdjstmntDt> [0..1] Date 743 ExpiryDateTime <XpryDtTm> [0..1] DateTime 743 InstructedAmount <InstdAmt> [0..1] Amount C2, C12 743 ExchangeRate <XchgRate> [0..1] Rate 744 AgreedRate <AgrdRate> [0..1] 744 UnitCurrency <UnitCcy> [0..1] CodeSet C2 744 QuotedCurrency <QtdCcy> [0..1] CodeSet C2 744 PreAgreedExchangeRate <PreAgrdXchgRate> [1..1] Rate 745 QuotationDateTime <QtnDtTm> [0..1] DateTime 745 QuoteIdentification <QtId> [0..1] IdentifierSet 745 ForeignExchangeAgent <FXAgt> [0..1] ± 745 ChargeBearer <ChrgBr> [1..1] CodeSet 746 ChargesInformation <ChrgsInf> [0..*] 746 Amount <Amt> [1..1] Amount C2, C12 747 Agent <Agt> [1..1] ± 747 Type <Tp> [0..1] 748 {Or Code <Cd> [1..1] CodeSet 748 Or} Proprietary <Prtry> [1..1] ± 748 MandateRelatedInformation <MndtRltdInf> [0..1] ± 749

Payments Clearing and Settlement - Maintenance 2025 - 730 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

PaymentSignature <PmtSgntr> [0..1] 749 {Or ILPV4 <ILPV4> [1..1] Text 750 Or} Signature <Sgntr> [1..1] Text 750 PreviousInstructingAgent1 <PrvsInstgAgt1> [0..1] ± 750 PreviousInstructingAgent1Account [0..1] ± C17, 750 <PrvsInstgAgt1Acct> C16 PreviousInstructingAgent2 <PrvsInstgAgt2> [0..1] ± 751 PreviousInstructingAgent2Account [0..1] ± C17, 752 <PrvsInstgAgt2Acct> C16 PreviousInstructingAgent3 <PrvsInstgAgt3> [0..1] ± 753 PreviousInstructingAgent3Account [0..1] ± C17, 753 <PrvsInstgAgt3Acct> C16 InstructingAgent <InstgAgt> [0..1] ± 754 InstructedAgent <InstdAgt> [0..1] ± 755 IntermediaryAgent1 <IntrmyAgt1> [0..1] ± 756 IntermediaryAgent1Account <IntrmyAgt1Acct> [0..1] ± C17, 757 C16 IntermediaryAgent2 <IntrmyAgt2> [0..1] ± 758 IntermediaryAgent2Account <IntrmyAgt2Acct> [0..1] ± C17, 758 C16 IntermediaryAgent3 <IntrmyAgt3> [0..1] ± 759 IntermediaryAgent3Account <IntrmyAgt3Acct> [0..1] ± C17, 760 C16 UltimateDebtor <UltmtDbtr> [0..1] ± 761 InitiatingParty <InitgPty> [0..1] ± 762 Debtor <Dbtr> [1..1] ± 763 DebtorAccount <DbtrAcct> [0..1] ± C17, 764 C16 DebtorAgent <DbtrAgt> [1..1] ± 765 DebtorAgentAccount <DbtrAgtAcct> [0..1] ± C17, 766 C16 CreditorAgent <CdtrAgt> [1..1] ± 767 CreditorAgentAccount <CdtrAgtAcct> [0..1] ± C17, 767 C16 Creditor <Cdtr> [1..1] ± 768 CreditorAccount <CdtrAcct> [0..1] ± C17, 769 C16

Payments Clearing and Settlement - Maintenance 2025 - 731 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

UltimateCreditor <UltmtCdtr> [0..1] ± 770 InstructionForCreditorAgent <InstrForCdtrAgt> [0..*] ± 771 InstructionForNextAgent <InstrForNxtAgt> [0..*] 772 Code <Cd> [0..1] CodeSet 772 InstructionInformation <InstrInf> [0..1] Text 772 Purpose <Purp> [0..1] ± 772 RegulatoryReporting <RgltryRptg> [0..10] ± 773 Tax <Tax> [0..1] 773 Creditor <Cdtr> [0..1] ± 775 Debtor <Dbtr> [0..1] ± 775 UltimateDebtor <UltmtDbtr> [0..1] ± 775 AdministrationZone <AdmstnZone> [0..1] Text 776 ReferenceNumber <RefNb> [0..1] Text 776 Method <Mtd> [0..1] Text 776 TotalTaxableBaseAmount <TtlTaxblBaseAmt> [0..1] Amount C2, C12 776 TotalTaxAmount <TtlTaxAmt> [0..1] Amount C2, C12 777 Date <Dt> [0..1] Date 777 SequenceNumber <SeqNb> [0..1] Quantity 777 Record <Rcrd> [0..*] 777 Type <Tp> [0..1] Text 778 Category <Ctgy> [0..1] Text 778 CategoryDetails <CtgyDtls> [0..1] Text 778 DebtorStatus <DbtrSts> [0..1] Text 779 CertificateIdentification <CertId> [0..1] Text 779 FormsCode <FrmsCd> [0..1] Text 779 Period <Prd> [0..1] 779 Year <Yr> [0..1] Year 779 Type <Tp> [0..1] CodeSet 779 FromToDate <FrToDt> [0..1] ± 780 TaxAmount <TaxAmt> [0..1] 781 Rate <Rate> [0..1] Rate 781

Payments Clearing and Settlement - Maintenance 2025 - 732 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 781 TotalAmount <TtlAmt> [0..1] Amount C2, C12 781 Details <Dtls> [0..*] 782 Period <Prd> [0..1] 782 Year <Yr> [0..1] Year 782 Type <Tp> [0..1] CodeSet 783 FromToDate <FrToDt> [0..1] ± 783 Amount <Amt> [1..1] Amount C2, C12 784 AdditionalInformation <AddtlInf> [0..1] Text 784 RelatedRemittanceInformation <RltdRmtInf> [0..10] 784 RemittanceIdentification <RmtId> [0..1] Text 785 RemittanceLocationDetails <RmtLctnDtls> [0..*] 785 Method <Mtd> [1..1] CodeSet 785 ElectronicAddress <ElctrncAdr> [0..1] Text 786 PostalAddress <PstlAdr> [0..1] 786 Name <Nm> [1..1] Text 786 Address <Adr> [1..1] ± 786 RemittanceInformation <RmtInf> [0..1] 787 Unstructured <Ustrd> [0..*] Text 791 Structured <Strd> [0..*] 791 ReferredDocumentInformation <RfrdDocInf> [0..*] 795 Type <Tp> [0..1] 797 CodeOrProprietary <CdOrPrtry> [1..1] 797 {Or Code <Cd> [1..1] CodeSet 797 Or} Proprietary <Prtry> [1..1] Text 797 Issuer <Issr> [0..1] Text 797 Number <Nb> [0..1] Text 798 RelatedDate <RltdDt> [0..1] 798 Type <Tp> [1..1] 798 {Or Code <Cd> [1..1] CodeSet 798 Or} Proprietary <Prtry> [1..1] Text 798

Payments Clearing and Settlement - Maintenance 2025 - 733 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

Date <Dt> [1..1] Date 798 LineDetails <LineDtls> [0..*] 799 Identification <Id> [1..*] 799 Type <Tp> [0..1] 800 CodeOrProprietary <CdOrPrtry> [1..1] 800 {Or Code <Cd> [1..1] CodeSet 800 Or} Proprietary <Prtry> [1..1] Text 800 Issuer <Issr> [0..1] Text 801 Number <Nb> [0..1] Text 801 RelatedDate <RltdDt> [0..1] Date 801 Description <Desc> [0..1] Text 801 Amount <Amt> [0..1] C39 801 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 802 Type <Tp> [1..1] 802 {Or Code <Cd> [1..1] CodeSet 803 Or} Proprietary <Prtry> [1..1] Text 803 Amount <Amt> [1..1] Amount C2, C12 803 AdjustmentAmountAndReason [0..*] 803 <AdjstmntAmtAndRsn> Amount <Amt> [1..1] Amount C2, C12 803 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 804 Reason <Rsn> [0..1] Text 804 AdditionalInformation <AddtlInf> [0..1] Text 804 ReferredDocumentAmount <RfrdDocAmt> [0..1] C39 804 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 805 Type <Tp> [1..1] 805 {Or Code <Cd> [1..1] CodeSet 806 Or} Proprietary <Prtry> [1..1] Text 806 Amount <Amt> [1..1] Amount C2, C12 806 AdjustmentAmountAndReason [0..*] 806 <AdjstmntAmtAndRsn> Amount <Amt> [1..1] Amount C2, C12 806 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 807

Payments Clearing and Settlement - Maintenance 2025 - 734 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

Reason <Rsn> [0..1] Text 807 AdditionalInformation <AddtlInf> [0..1] Text 807 CreditorReferenceInformation <CdtrRefInf> [0..1] 807 Type <Tp> [0..1] 808 CodeOrProprietary <CdOrPrtry> [1..1] 808 {Or Code <Cd> [1..1] CodeSet 808 Or} Proprietary <Prtry> [1..1] Text 808 Issuer <Issr> [0..1] Text 809 Reference <Ref> [0..1] Text 809 Invoicer <Invcr> [0..1] ± 809 Invoicee <Invcee> [0..1] ± 810 TaxRemittance <TaxRmt> [0..1] 811 Creditor <Cdtr> [0..1] ± 813 Debtor <Dbtr> [0..1] ± 813 UltimateDebtor <UltmtDbtr> [0..1] ± 813 AdministrationZone <AdmstnZone> [0..1] Text 814 ReferenceNumber <RefNb> [0..1] Text 814 Method <Mtd> [0..1] Text 814 TotalTaxableBaseAmount <TtlTaxblBaseAmt> [0..1] Amount C2, C12 814 TotalTaxAmount <TtlTaxAmt> [0..1] Amount C2, C12 815 Date <Dt> [0..1] Date 815 SequenceNumber <SeqNb> [0..1] Quantity 815 Record <Rcrd> [0..*] 815 Type <Tp> [0..1] Text 816 Category <Ctgy> [0..1] Text 816 CategoryDetails <CtgyDtls> [0..1] Text 816 DebtorStatus <DbtrSts> [0..1] Text 817 CertificateIdentification <CertId> [0..1] Text 817 FormsCode <FrmsCd> [0..1] Text 817 Period <Prd> [0..1] 817 Year <Yr> [0..1] Year 817

Payments Clearing and Settlement - Maintenance 2025 - 735 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

Type <Tp> [0..1] CodeSet 817 FromToDate <FrToDt> [0..1] ± 818 TaxAmount <TaxAmt> [0..1] 819 Rate <Rate> [0..1] Rate 819 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 819 TotalAmount <TtlAmt> [0..1] Amount C2, C12 819 Details <Dtls> [0..*] 820 Period <Prd> [0..1] 820 Year <Yr> [0..1] Year 820 Type <Tp> [0..1] CodeSet 821 FromToDate <FrToDt> [0..1] ± 821 Amount <Amt> [1..1] Amount C2, C12 822 AdditionalInformation <AddtlInf> [0..1] Text 822 GarnishmentRemittance <GrnshmtRmt> [0..1] 822 Type <Tp> [1..1] 823 CodeOrProprietary <CdOrPrtry> [1..1] 823 {Or Code <Cd> [1..1] CodeSet 824 Or} Proprietary <Prtry> [1..1] Text 824 Issuer <Issr> [0..1] Text 824 Garnishee <Grnshee> [0..1] ± 824 GarnishmentAdministrator <GrnshmtAdmstr> [0..1] ± 825 ReferenceNumber <RefNb> [0..1] Text 826 Date <Dt> [0..1] Date 827 RemittedAmount <RmtdAmt> [0..1] Amount C2, C12 827 FamilyMedicalInsuranceIndicator [0..1] Indicator 827 <FmlyMdclInsrncInd> EmployeeTerminationIndicator [0..1] Indicator 827 <MplyeeTermntnInd> SecuritiesData <SctiesData> [0..*] 827 UniqueTransactionIdentifier <UnqTxIdr> [1..1] IdentifierSet 828 Amount <Amt> [0..1] Amount C1, C11 828 AdditionalRemittanceInformation <AddtlRmtInf> [0..3] Text 828 SupplementaryData <SplmtryData> [0..*] ± C46 828

Payments Clearing and Settlement - Maintenance 2025 - 736 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Constraints

- ChargeBearerAndChargesInformationRule If ChargeBearer contains DEBT, then ChargesInformation may be present to communicate charges that have been added for (the) InstructedAgent(s). If ChargeBearer contains CRED, then at least one occurrence of ChargesInformation must be present to communicate charges that have been deducted from the InstructedAmount by (the) InstructingAgent(s). If ChargeBearer contains SHAR or SLEV, then ChargesInformation is optional.

On Condition /ChargeBearer is equal to value 'BorneByCreditor' Following Must be True /ChargesInformation[1] Must be present

- ChargesAmountGuideline If ChargesInformation is present, then the currency of ChargesInformation/ChargesAmount is recommended to be the same as the currency of InterbankSettlementAmount.
- ChargesInformationAndInstructedAmountRule If ChargesInformation is present, then InstructedAmount must be present.

On Condition /ChargesInformation[1] is present And /ChargesInformation[*]/Amount is present Following Must be True /InstructedAmount Must be present

- ChargesInformationGuideline The repetitive ChargesInformation should contain all information on charges amount and which party has taken the charges, separately for each agent along the payment chain.
- InstructedAmountAndExchangeRate1Rule If InstructedAmount is present and the currency is different from the currency in InterbankSettlementAmount, then ExchangeRate must be present.

On Condition /InstructedAmount is present And /InstructedAmount/attribute::Currency is different from / InterbankSettlementAmount/attribute::Currency Following Must be True /ExchangeRate Must be present

- InstructedAmountAndExchangeRate2Rule If InstructedAmount is present and the currency is the same as the currency in InterbankSettlementAmount, then ExchangeRate is not allowed.

On Condition /InstructedAmount is present And /InstructedAmount/attribute::Currency is equal to / InterbankSettlementAmount/attribute::Currency Following Must be True /ExchangeRate Must be absent

- InstructedAmountAndExchangeRate3Rule If InstructedAmount is not present, then ExchangeRate is not allowed.

Payments Clearing and Settlement - Maintenance 2025 - 737 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 On Condition /InstructedAmount is absent Following Must be True /ExchangeRate Must be absent

- InstructionForCreditorAgentRule If InstructionForCreditorAgent/Code contains CHQB (PayCreditorByCheque), then CreditorAccount is not allowed.

if at least one occurrence of [InstructionForCreditorAgent/Code] has value included in the following list 'CHQB' , then the following element(s) [CreditorAccount] must be absent

- IntermediaryAgent1AccountRule If IntermediaryAgent1Account is present, then IntermediaryAgent1 must be present.

On Condition /IntermediaryAgent1 is absent Following Must be True /IntermediaryAgent1Account Must be absent

- IntermediaryAgent2AccountRule If IntermediaryAgent2Account is present, then IntermediaryAgent2 must be present.

On Condition /IntermediaryAgent2 is absent Following Must be True /IntermediaryAgent2Account Must be absent

- IntermediaryAgent2Rule If IntermediaryAgent2 is present, then IntermediaryAgent1 must be present.

On Condition /IntermediaryAgent2 is present Following Must be True /IntermediaryAgent1 Must be present

- IntermediaryAgent3AccountRule If IntermediaryAgent3Account is present, then IntermediaryAgent3 must be present.

On Condition /IntermediaryAgent3 is absent Following Must be True /IntermediaryAgent3Account Must be absent

- IntermediaryAgent3Rule If IntermediaryAgent3 is present, then IntermediaryAgent2 must be present.

On Condition /IntermediaryAgent3 is present Following Must be True /IntermediaryAgent2 Must be present

- PreviousInstructingAgent1AccountRule If PreviousInstructingAgent1Account is present, then PreviousInstructingAgent1 must be present.

On Condition /PreviousInstructingAgent1 is absent Following Must be True /PreviousInstructingAgent1Account Must be absent

Payments Clearing and Settlement - Maintenance 2025 - 738 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

- PreviousInstructingAgent1Guideline It is recommended that, when present, PreviousInstructingAgent1 is the closest to the DebtorAgent in the payment chain.
- PreviousInstructingAgent2AccountRule If PreviousInstructingAgent2Account is present, then PreviousInstructingAgent2 must be present.

On Condition /PreviousInstructingAgent2 is absent Following Must be True /PreviousInstructingAgent2Account Must be absent

- PreviousInstructingAgent2Rule If PreviousInstructingAgent2 is present, then PreviousInstructingAgent1 must be present.

On Condition /PreviousInstructingAgent2 is present Following Must be True /PreviousInstructingAgent1 Must be present

- PreviousInstructingAgent3AccountRule If PreviousInstructingAgent3Account is present, then PreviousInstructingAgent3 must be present.

On Condition /PreviousInstructingAgent3 is absent Following Must be True /PreviousInstructingAgent3Account Must be absent

- PreviousInstructingAgent3Rule If PreviousInstructingAgent3 is present, then PreviousInstructingAgent2 must be present.

On Condition /PreviousInstructingAgent3 is present Following Must be True /PreviousInstructingAgent2 Must be present

- UltimateCreditorGuideline UltimateCreditor may only be present if different from Creditor.
- UltimateDebtorGuideline UltimateDebtor may only be present if different from Debtor.

#### 6.4.2.1 PaymentIdentification <PmtId>

Presence: [1..1] Definition: Set of elements used to reference a payment instruction. Impacted by: C52 "TransactionIdentificationPresenceRule"

Payments Clearing and Settlement - Maintenance 2025 - 739 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

PaymentIdentification <PmtId> contains the following elements (see "PaymentIdentification13" on page 1183 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. InstructionIdentification <InstrId> [0..1] Text 1183 EndToEndIdentification <EndToEndId> [1..1] Text 1184 TransactionIdentification <TxId> [0..1] Text 1184 UETR <UETR> [0..1] IdentifierSet 1184 ClearingSystemReference <ClrSysRef> [0..1] Text 1184

Constraints

- TransactionIdentificationPresenceRule TransactionIdentification or UETR must be present. Both may be present

Following Must be True /TransactionIdentification Must be present Or /UETR Must be present

#### 6.4.2.2 PaymentTypeInformation <PmtTpInf>

Presence: [0..1] Definition: Set of elements used to further specify the type of transaction. PaymentTypeInformation <PmtTpInf> contains the following elements (see "PaymentTypeInformation28" on page 1203 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. InstructionPriority <InstrPrty> [0..1] CodeSet 1204 ClearingChannel <ClrChanl> [0..1] CodeSet 1204 ServiceLevel <SvcLvl> [0..*] 1204 {Or Code <Cd> [1..1] CodeSet 1205 Or} Proprietary <Prtry> [1..1] Text 1205 LocalInstrument <LclInstrm> [0..1] 1205 {Or Code <Cd> [1..1] CodeSet 1205 Or} Proprietary <Prtry> [1..1] Text 1205 CategoryPurpose <CtgyPurp> [0..1] 1205 {Or Code <Cd> [1..1] CodeSet 1206 Or} Proprietary <Prtry> [1..1] Text 1206

#### 6.4.2.3 InterbankSettlementAmount <IntrBkSttlmAmt>

Presence: [1..1]

Payments Clearing and Settlement - Maintenance 2025 - 740 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Amount of money moved between the instructing agent and the instructed agent. Impacted by: C1 "ActiveCurrency", C11 "CurrencyAmount" Datatype: "ActiveCurrencyAndAmount" on page 1222

Constraints

- ActiveCurrency The currency code must be a valid active currency code, not yet withdrawn on the day the message containing the currency is exchanged. Valid active currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and are not yet withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot.

#### 6.4.2.4 InterbankSettlementDate <IntrBkSttlmDt>

Presence: [0..1] Definition: Date on which the amount of money ceases to be available to the agent that owes it and when the amount of money becomes available to the agent to which it is due. Datatype: "ISODate" on page 1239

#### 6.4.2.5 SettlementPriority <SttlmPrty>

Presence: [0..1] Definition: Indicator of the urgency or order of importance that the instructing party would like the instructed party to apply to the processing of the settlement instruction. Datatype: "Priority3Code" on page 1236

CodeName Name Definition URGT Urgent Priority level is urgent (highest priority possible). HIGH High Priority level is high. NORM Normal Priority level is normal.

#### 6.4.2.6 SettlementTimeIndication <SttlmTmIndctn>

Presence: [0..1] Definition: Provides information on the occurred settlement time of the payment transaction. SettlementTimeIndication <SttlmTmIndctn> contains the following SettlementDateTimeIndication1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. DebitDateTime <DbtDtTm> [0..1] DateTime 742 CreditDateTime <CdtDtTm> [0..1] DateTime 742

Payments Clearing and Settlement - Maintenance 2025 - 741 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

#### 6.4.2.6.1 DebitDateTime <DbtDtTm>

Presence: [0..1] Definition: Date and time at which a payment has been debited at the transaction administrator. In the case of TARGET, the date and time at which the payment has been debited at the central bank, expressed in Central European Time (CET). Datatype: "ISODateTime" on page 1239

#### 6.4.2.6.2 CreditDateTime <CdtDtTm>

Presence: [0..1] Definition: Date and time at which a payment has been credited at the transaction administrator. In the case of TARGET, the date and time at which the payment has been credited at the receiving central bank, expressed in Central European Time (CET). Datatype: "ISODateTime" on page 1239

#### 6.4.2.7 SettlementTimeRequest <SttlmTmReq>

Presence: [0..1] Definition: Provides information on the requested settlement time of the payment instruction. SettlementTimeRequest <SttlmTmReq> contains the following elements (see "SettlementTimeRequest2" on page 1202 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. CLSTime <CLSTm> [0..1] Time 1202 TillTime <TillTm> [0..1] Time 1203 FromTime <FrTm> [0..1] Time 1203 RejectTime <RjctTm> [0..1] Time 1203

#### 6.4.2.8 AdditionalDateTime <AddtlDtTm>

Presence: [0..1] Definition: Series of additional date and time data that can be applied to the payment. Impacted by: C3 "AdditionalDateTimePresenceRule" AdditionalDateTime <AddtlDtTm> contains the following AdditionalDateTime1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. AcceptanceDateTime <AccptncDtTm> [0..1] DateTime 743 PoolingAdjustmentDate <PoolgAdjstmntDt> [0..1] Date 743 ExpiryDateTime <XpryDtTm> [0..1] DateTime 743

Payments Clearing and Settlement - Maintenance 2025 - 742 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Constraints

- AdditionalDateTimePresenceRule AcceptanceDateTime or PoolingAdjustmentDate or ExpiryDateTime must be present. All can be present.

Following Must be True /AcceptanceDateTime Must be present Or /PoolingAdjustmentDate Must be present Or /ExpiryDateTime Must be present

#### 6.4.2.8.1 AcceptanceDateTime <AccptncDtTm>

Presence: [0..1] Definition: Point in time when the payment order from the initiating party meets the processing conditions of the account servicing agent. This means that the account servicing agent has received the payment order and has applied checks such as authorisation, availability of funds. Datatype: "ISODateTime" on page 1239

#### 6.4.2.8.2 PoolingAdjustmentDate <PoolgAdjstmntDt>

Presence: [0..1] Definition: Date used for the correction of the value date of a cash pool movement that has been posted with a different value date. Datatype: "ISODate" on page 1239

#### 6.4.2.8.3 ExpiryDateTime <XpryDtTm>

Presence: [0..1] Definition: Date and time on which the payment should be expired if it has not settled. Datatype: "ISODateTime" on page 1239

#### 6.4.2.9 InstructedAmount <InstdAmt>

Presence: [0..1] Definition: Amount of money to be moved between the debtor and creditor, before deduction of charges, expressed in the currency as ordered by the initiating party. Usage: This amount has to be transported unchanged through the transaction chain. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217.

Payments Clearing and Settlement - Maintenance 2025 - 743 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Note: The decimal separator is a dot.

#### 6.4.2.10 ExchangeRate <XchgRate>

Presence: [0..1] Definition: Factor used to convert an amount from one currency into another. This reflects the price at which one currency was bought with another currency. Datatype: "BaseOneRate" on page 1242

#### 6.4.2.11 AgreedRate <AgrdRate>

Presence: [0..1] Definition: Set of elements providing information about a pre-agreed exchange rate.

Usage: This element can only be used where agreed either bilaterally or multilaterally as part of a payment scheme. AgreedRate <AgrdRate> contains the following CurrencyExchange26 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. UnitCurrency <UnitCcy> [0..1] CodeSet C2 744 QuotedCurrency <QtdCcy> [0..1] CodeSet C2 744 PreAgreedExchangeRate <PreAgrdXchgRate> [1..1] Rate 745 QuotationDateTime <QtnDtTm> [0..1] DateTime 745 QuoteIdentification <QtId> [0..1] IdentifierSet 745 ForeignExchangeAgent <FXAgt> [0..1] ± 745

#### 6.4.2.11.1 UnitCurrency <UnitCcy>

Presence: [0..1] Definition: Currency in which the rate of exchange is expressed in a currency exchange. In the example GBP 1.00 = USD 1.30, the unit currency is GBP. Impacted by: C2 "ActiveOrHistoricCurrency" Datatype: "ActiveOrHistoricCurrencyCode" on page 1224

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.

#### 6.4.2.11.2 QuotedCurrency <QtdCcy>

Presence: [0..1]

Payments Clearing and Settlement - Maintenance 2025 - 744 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Currency into which the base (unit) currency is converted. In the example GBP 1.00 = USD 1.30, the unit currency is USD. Impacted by: C2 "ActiveOrHistoricCurrency" Datatype: "ActiveOrHistoricCurrencyCode" on page 1224

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.

#### 6.4.2.11.3 PreAgreedExchangeRate <PreAgrdXchgRate>

Presence: [1..1] Definition: The value of one currency expressed in relation to another currency. ExchangeRate expresses the ratio between UnitCurrency and QuotedCurrency. (Amount in UnitCurrency * ExchangeRate = Amount in QuotedCurrency) Datatype: "BaseOneRate" on page 1242

#### 6.4.2.11.4 QuotationDateTime <QtnDtTm>

Presence: [0..1] Definition: Date and time at which an exchange rate is quoted. Datatype: "ISODateTime" on page 1239

#### 6.4.2.11.5 QuoteIdentification <QtId>

Presence: [0..1] Definition: Unique identification to unambiguously identify the quote issued by the ForeignExchangeAgent.

Usage: This identification must be passed on throughout the entire end-to-end chain. Datatype: "UUIDv4Identifier" on page 1241

#### 6.4.2.11.6 ForeignExchangeAgent <FXAgt>

Presence: [0..1] Definition: Agent who undertakes the conversion of funds from the unit currency to the quoted currency.

Usage: The ForeignExchangeAgent must receive the AgreedRate block unchanged.

Payments Clearing and Settlement - Maintenance 2025 - 745 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

ForeignExchangeAgent <FXAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.12 ChargeBearer <ChrgBr>

Presence: [1..1] Definition: Specifies which party/parties will bear the charges associated with the processing of the payment transaction. Datatype: "ChargeBearerType1Code" on page 1225

CodeName Name Definition DEBT BorneByDebtor All transaction charges are to be borne by the debtor. CRED BorneByCreditor All transaction charges are to be borne by the creditor. SHAR Shared In a credit transfer context, means that transaction charges on the sender side are to be borne by the debtor, transaction charges on the receiver side are to be borne by the creditor. In a direct debit context, means that transaction charges on the sender side are to be borne by the creditor, transaction charges on the receiver side are to be borne by the debtor. SLEV FollowingServiceLevel Charges are to be applied following the rules agreed in the service level and/or scheme.

#### 6.4.2.13 ChargesInformation <ChrgsInf>

Presence: [0..*]

Payments Clearing and Settlement - Maintenance 2025 - 746 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Provides information on the charges to be paid by the charge bearer(s) related to the payment transaction. ChargesInformation <ChrgsInf> contains the following Charges16 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Amount <Amt> [1..1] Amount C2, C12 747 Agent <Agt> [1..1] ± 747 Type <Tp> [0..1] 748 {Or Code <Cd> [1..1] CodeSet 748 Or} Proprietary <Prtry> [1..1] ± 748

#### 6.4.2.13.1 Amount <Amt>

Presence: [1..1] Definition: Transaction charges to be paid by the charge bearer. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot.

#### 6.4.2.13.2 Agent <Agt>

Presence: [1..1] Definition: Agent that takes the transaction charges or to which the transaction charges are due.

Payments Clearing and Settlement - Maintenance 2025 - 747 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Agent <Agt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.13.3 Type <Tp>

Presence: [0..1] Definition: Defines the type of charges. Type <Tp> contains one of the following ChargeType3Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 748 Or} Proprietary <Prtry> [1..1] ± 748

6.4.2.13.3.1 Code <Cd> Presence: [1..1] Definition: Charge type, in a coded form. Datatype: "ExternalChargeType1Code" on page 1228 6.4.2.13.3.2 Proprietary <Prtry> Presence: [1..1] Definition: Type of charge in a proprietary form, as defined by the issuer.

Payments Clearing and Settlement - Maintenance 2025 - 748 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Proprietary <Prtry> contains the following elements (see "GenericIdentification3" on page 1184 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [1..1] Text 1185 Issuer <Issr> [0..1] Text 1185

#### 6.4.2.14 MandateRelatedInformation <MndtRltdInf>

Presence: [0..1] Definition: Provides further details of the mandate signed between the creditor and the debtor. MandateRelatedInformation <MndtRltdInf> contains the following elements (see "CreditTransferMandateData1" on page 1169 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. MandateIdentification <MndtId> [0..1] Text 1169 Type <Tp> [0..1] ± 1169 DateOfSignature <DtOfSgntr> [0..1] Date 1170 DateOfVerification <DtOfVrfctn> [0..1] DateTime 1170 ElectronicSignature <ElctrncSgntr> [0..1] Binary 1170 FirstPaymentDate <FrstPmtDt> [0..1] Date 1170 FinalPaymentDate <FnlPmtDt> [0..1] Date 1170 Frequency <Frqcy> [0..1] ± 1171 Reason <Rsn> [0..1] 1171 {Or Code <Cd> [1..1] CodeSet 1171 Or} Proprietary <Prtry> [1..1] Text 1171

#### 6.4.2.15 PaymentSignature <PmtSgntr>

Presence: [0..1] Definition: Cryptographic key identifying terms agreed by agents within the payment chain presettlement. This key can also be used post-settlement to confirm the payment has been credited as intended. PaymentSignature <PmtSgntr> contains one of the following CryptographicKey1Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or ILPV4 <ILPV4> [1..1] Text 750 Or} Signature <Sgntr> [1..1] Text 750

Payments Clearing and Settlement - Maintenance 2025 - 749 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

#### 6.4.2.15.1 ILPV4 <ILPV4>

Presence: [1..1] Definition: Cryptographic key represented as a ILP V4 packet. Datatype: "HexBinaryText" on page 1243

#### 6.4.2.15.2 Signature <Sgntr>

Presence: [1..1] Definition: Cryptographic key represented as a signature. Datatype: "SHA256SignatureText" on page 1247

#### 6.4.2.16 PreviousInstructingAgent1 <PrvsInstgAgt1>

Presence: [0..1] Definition: Agent between the debtor's agent and the instructing agent.

Usage: If more than one previous instructing agent is present, then PreviousInstructingAgent1 identifies the agent between the DebtorAgent and the PreviousInstructingAgent2. PreviousInstructingAgent1 <PrvsInstgAgt1> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.17 PreviousInstructingAgent1Account <PrvsInstgAgt1Acct>

Presence: [0..1] Definition: Unambiguous identification of the account of the previous instructing agent at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 750 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

PreviousInstructingAgent1Account <PrvsInstgAgt1Acct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.18 PreviousInstructingAgent2 <PrvsInstgAgt2>

Presence: [0..1] Definition: Agent between the debtor's agent and the instructing agent.

Usage: If more than two previous instructing agent are present, then PreviousInstructingAgent2 identifies the agent between the PreviousInstructingAgent1 and the PreviousInstructingAgent3.

Payments Clearing and Settlement - Maintenance 2025 - 751 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

PreviousInstructingAgent2 <PrvsInstgAgt2> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.19 PreviousInstructingAgent2Account <PrvsInstgAgt2Acct>

Presence: [0..1] Definition: Unambiguous identification of the account of the previous instructing agent at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline" PreviousInstructingAgent2Account <PrvsInstgAgt2Acct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Payments Clearing and Settlement - Maintenance 2025 - 752 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.20 PreviousInstructingAgent3 <PrvsInstgAgt3>

Presence: [0..1] Definition: Agent between the debtor's agent and the instructing agent.

Usage: If PreviousInstructingAgent3 is present, then PreviousInstructingAgent3 identifies the agent between the PreviousInstructingAgent2 and the InstructingAgent. PreviousInstructingAgent3 <PrvsInstgAgt3> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.21 PreviousInstructingAgent3Account <PrvsInstgAgt3Acct>

Presence: [0..1] Definition: Unambiguous identification of the account of the previous instructing agent at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 753 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

PreviousInstructingAgent3Account <PrvsInstgAgt3Acct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.22 InstructingAgent <InstgAgt>

Presence: [0..1] Definition: Agent that instructs the next party in the chain to carry out the (set of) instruction(s).

Payments Clearing and Settlement - Maintenance 2025 - 754 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

InstructingAgent <InstgAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.23 InstructedAgent <InstdAgt>

Presence: [0..1] Definition: Agent that is instructed by the previous party in the chain to carry out the (set of) instruction(s).

Payments Clearing and Settlement - Maintenance 2025 - 755 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

InstructedAgent <InstdAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.24 IntermediaryAgent1 <IntrmyAgt1>

Presence: [0..1] Definition: Agent between the debtor's agent and the creditor's agent. Usage: If more than one intermediary agent is present, then IntermediaryAgent1 identifies the agent between the DebtorAgent and the IntermediaryAgent2.

Payments Clearing and Settlement - Maintenance 2025 - 756 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

IntermediaryAgent1 <IntrmyAgt1> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.25 IntermediaryAgent1Account <IntrmyAgt1Acct>

Presence: [0..1] Definition: Unambiguous identification of the account of the intermediary agent 1 at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline" IntermediaryAgent1Account <IntrmyAgt1Acct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Payments Clearing and Settlement - Maintenance 2025 - 757 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.26 IntermediaryAgent2 <IntrmyAgt2>

Presence: [0..1] Definition: Agent between the debtor's agent and the creditor's agent. Usage: If more than two intermediary agents are present, then IntermediaryAgent2 identifies the agent between the IntermediaryAgent1 and the IntermediaryAgent3. IntermediaryAgent2 <IntrmyAgt2> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.27 IntermediaryAgent2Account <IntrmyAgt2Acct>

Presence: [0..1] Definition: Unambiguous identification of the account of the intermediary agent 2 at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 758 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

IntermediaryAgent2Account <IntrmyAgt2Acct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.28 IntermediaryAgent3 <IntrmyAgt3>

Presence: [0..1] Definition: Agent between the debtor's agent and the creditor's agent. Usage: If IntermediaryAgent3 is present, then it identifies the agent between the IntermediaryAgent 2 and the CreditorAgent.

Payments Clearing and Settlement - Maintenance 2025 - 759 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

IntermediaryAgent3 <IntrmyAgt3> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.29 IntermediaryAgent3Account <IntrmyAgt3Acct>

Presence: [0..1] Definition: Unambiguous identification of the account of the intermediary agent 3 at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline" IntermediaryAgent3Account <IntrmyAgt3Acct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Payments Clearing and Settlement - Maintenance 2025 - 760 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.30 UltimateDebtor <UltmtDbtr>

Presence: [0..1] Definition: Ultimate party that owes an amount of money to the (ultimate) creditor.

Payments Clearing and Settlement - Maintenance 2025 - 761 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

UltimateDebtor <UltmtDbtr> contains the following elements (see "PartyIdentification272" on page 1193 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [0..1] Text 1194 PostalAddress <PstlAdr> [0..1] ± 1195 Identification <Id> [0..1] 1195 {Or OrganisationIdentification <OrgId> [1..1] 1196 AnyBIC <AnyBIC> [0..1] IdentifierSet C4 1197 LEI <LEI> [0..1] IdentifierSet 1197 Other <Othr> [0..*] 1197 Identification <Id> [1..1] Text 1198 SchemeName <SchmeNm> [0..1] 1198 {Or Code <Cd> [1..1] CodeSet 1198 Or} Proprietary <Prtry> [1..1] Text 1198 Issuer <Issr> [0..1] Text 1198 Or} PrivateIdentification <PrvtId> [1..1] 1198 DateAndPlaceOfBirth <DtAndPlcOfBirth> [0..1] 1199 BirthDate <BirthDt> [1..1] Date 1199 ProvinceOfBirth <PrvcOfBirth> [0..1] Text 1199 CityOfBirth <CityOfBirth> [1..1] Text 1200 CountryOfBirth <CtryOfBirth> [1..1] CodeSet C10 1200 Other <Othr> [0..*] 1200 Identification <Id> [1..1] Text 1200 SchemeName <SchmeNm> [0..1] 1200 {Or Code <Cd> [1..1] CodeSet 1201 Or} Proprietary <Prtry> [1..1] Text 1201 Issuer <Issr> [0..1] Text 1201 CountryOfResidence <CtryOfRes> [0..1] CodeSet C10 1201 ContactDetails <CtctDtls> [0..1] ± 1201

#### 6.4.2.31 InitiatingParty <InitgPty>

Presence: [0..1] Definition: Party that initiates the payment. Usage: This can be either the debtor or a party that initiates the credit transfer on behalf of the debtor.

Payments Clearing and Settlement - Maintenance 2025 - 762 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

InitiatingParty <InitgPty> contains the following elements (see "PartyIdentification272" on page 1193 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [0..1] Text 1194 PostalAddress <PstlAdr> [0..1] ± 1195 Identification <Id> [0..1] 1195 {Or OrganisationIdentification <OrgId> [1..1] 1196 AnyBIC <AnyBIC> [0..1] IdentifierSet C4 1197 LEI <LEI> [0..1] IdentifierSet 1197 Other <Othr> [0..*] 1197 Identification <Id> [1..1] Text 1198 SchemeName <SchmeNm> [0..1] 1198 {Or Code <Cd> [1..1] CodeSet 1198 Or} Proprietary <Prtry> [1..1] Text 1198 Issuer <Issr> [0..1] Text 1198 Or} PrivateIdentification <PrvtId> [1..1] 1198 DateAndPlaceOfBirth <DtAndPlcOfBirth> [0..1] 1199 BirthDate <BirthDt> [1..1] Date 1199 ProvinceOfBirth <PrvcOfBirth> [0..1] Text 1199 CityOfBirth <CityOfBirth> [1..1] Text 1200 CountryOfBirth <CtryOfBirth> [1..1] CodeSet C10 1200 Other <Othr> [0..*] 1200 Identification <Id> [1..1] Text 1200 SchemeName <SchmeNm> [0..1] 1200 {Or Code <Cd> [1..1] CodeSet 1201 Or} Proprietary <Prtry> [1..1] Text 1201 Issuer <Issr> [0..1] Text 1201 CountryOfResidence <CtryOfRes> [0..1] CodeSet C10 1201 ContactDetails <CtctDtls> [0..1] ± 1201

#### 6.4.2.32 Debtor <Dbtr>

Presence: [1..1] Definition: Party that owes an amount of money to the (ultimate) creditor.

Payments Clearing and Settlement - Maintenance 2025 - 763 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Debtor <Dbtr> contains the following elements (see "PartyIdentification272" on page 1193 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [0..1] Text 1194 PostalAddress <PstlAdr> [0..1] ± 1195 Identification <Id> [0..1] 1195 {Or OrganisationIdentification <OrgId> [1..1] 1196 AnyBIC <AnyBIC> [0..1] IdentifierSet C4 1197 LEI <LEI> [0..1] IdentifierSet 1197 Other <Othr> [0..*] 1197 Identification <Id> [1..1] Text 1198 SchemeName <SchmeNm> [0..1] 1198 {Or Code <Cd> [1..1] CodeSet 1198 Or} Proprietary <Prtry> [1..1] Text 1198 Issuer <Issr> [0..1] Text 1198 Or} PrivateIdentification <PrvtId> [1..1] 1198 DateAndPlaceOfBirth <DtAndPlcOfBirth> [0..1] 1199 BirthDate <BirthDt> [1..1] Date 1199 ProvinceOfBirth <PrvcOfBirth> [0..1] Text 1199 CityOfBirth <CityOfBirth> [1..1] Text 1200 CountryOfBirth <CtryOfBirth> [1..1] CodeSet C10 1200 Other <Othr> [0..*] 1200 Identification <Id> [1..1] Text 1200 SchemeName <SchmeNm> [0..1] 1200 {Or Code <Cd> [1..1] CodeSet 1201 Or} Proprietary <Prtry> [1..1] Text 1201 Issuer <Issr> [0..1] Text 1201 CountryOfResidence <CtryOfRes> [0..1] CodeSet C10 1201 ContactDetails <CtctDtls> [0..1] ± 1201

#### 6.4.2.33 DebtorAccount <DbtrAcct>

Presence: [0..1] Definition: Unambiguous identification of the account of the debtor to which a debit entry will be made as a result of the transaction. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 764 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

DebtorAccount <DbtrAcct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.34 DebtorAgent <DbtrAgt>

Presence: [1..1] Definition: Financial institution servicing an account for the debtor.

Payments Clearing and Settlement - Maintenance 2025 - 765 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

DebtorAgent <DbtrAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.35 DebtorAgentAccount <DbtrAgtAcct>

Presence: [0..1] Definition: Unambiguous identification of the account of the debtor agent at its servicing agent in the payment chain. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline" DebtorAgentAccount <DbtrAgtAcct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Payments Clearing and Settlement - Maintenance 2025 - 766 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.36 CreditorAgent <CdtrAgt>

Presence: [1..1] Definition: Financial institution servicing an account for the creditor. CreditorAgent <CdtrAgt> contains the following elements (see "BranchAndFinancialInstitutionIdentification8" on page 1173 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FinancialInstitutionIdentification <FinInstnId> [1..1] 1174 BICFI <BICFI> [0..1] IdentifierSet C5 1174 ClearingSystemMemberIdentification <ClrSysMmbId> [0..1] ± 1175 LEI <LEI> [0..1] IdentifierSet 1175 Name <Nm> [0..1] Text 1175 PostalAddress <PstlAdr> [0..1] ± 1175 Other <Othr> [0..1] ± 1176 BranchIdentification <BrnchId> [0..1] 1177 Identification <Id> [0..1] Text 1177 LEI <LEI> [0..1] IdentifierSet 1177 Name <Nm> [0..1] Text 1177 PostalAddress <PstlAdr> [0..1] ± 1177

#### 6.4.2.37 CreditorAgentAccount <CdtrAgtAcct>

Presence: [0..1] Definition: Unambiguous identification of the account of the creditor agent at its servicing agent to which a credit entry will be made as a result of the payment transaction. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 767 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

CreditorAgentAccount <CdtrAgtAcct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.38 Creditor <Cdtr>

Presence: [1..1] Definition: Party to which an amount of money is due.

Payments Clearing and Settlement - Maintenance 2025 - 768 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Creditor <Cdtr> contains the following elements (see "PartyIdentification272" on page 1193 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [0..1] Text 1194 PostalAddress <PstlAdr> [0..1] ± 1195 Identification <Id> [0..1] 1195 {Or OrganisationIdentification <OrgId> [1..1] 1196 AnyBIC <AnyBIC> [0..1] IdentifierSet C4 1197 LEI <LEI> [0..1] IdentifierSet 1197 Other <Othr> [0..*] 1197 Identification <Id> [1..1] Text 1198 SchemeName <SchmeNm> [0..1] 1198 {Or Code <Cd> [1..1] CodeSet 1198 Or} Proprietary <Prtry> [1..1] Text 1198 Issuer <Issr> [0..1] Text 1198 Or} PrivateIdentification <PrvtId> [1..1] 1198 DateAndPlaceOfBirth <DtAndPlcOfBirth> [0..1] 1199 BirthDate <BirthDt> [1..1] Date 1199 ProvinceOfBirth <PrvcOfBirth> [0..1] Text 1199 CityOfBirth <CityOfBirth> [1..1] Text 1200 CountryOfBirth <CtryOfBirth> [1..1] CodeSet C10 1200 Other <Othr> [0..*] 1200 Identification <Id> [1..1] Text 1200 SchemeName <SchmeNm> [0..1] 1200 {Or Code <Cd> [1..1] CodeSet 1201 Or} Proprietary <Prtry> [1..1] Text 1201 Issuer <Issr> [0..1] Text 1201 CountryOfResidence <CtryOfRes> [0..1] CodeSet C10 1201 ContactDetails <CtctDtls> [0..1] ± 1201

#### 6.4.2.39 CreditorAccount <CdtrAcct>

Presence: [0..1] Definition: Unambiguous identification of the account of the creditor to which a credit entry will be posted as a result of the payment transaction. Impacted by: C17 "IdentificationOrProxyPresenceRule", C16 "IdentificationAndProxyGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 769 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

CreditorAccount <CdtrAcct> contains the following elements (see "CashAccount40" on page 1161 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [0..1] ± 1161 Type <Tp> [0..1] ± 1161 Currency <Ccy> [0..1] CodeSet C2 1162 Name <Nm> [0..1] Text 1162 Proxy <Prxy> [0..1] ± 1162

Constraints

- IdentificationAndProxyGuideline If the account identification is not defined through a conventional identification such as an email address or a mobile number, then the proxy element should be used for the identification of the account.
- IdentificationOrProxyPresenceRule Identification must be present or Proxy must be present. Both may be present.

Following Must be True /Identification Must be present Or /Proxy Must be present

#### 6.4.2.40 UltimateCreditor <UltmtCdtr>

Presence: [0..1] Definition: Ultimate party to which an amount of money is due.

Payments Clearing and Settlement - Maintenance 2025 - 770 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

UltimateCreditor <UltmtCdtr> contains the following elements (see "PartyIdentification272" on page 1193 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [0..1] Text 1194 PostalAddress <PstlAdr> [0..1] ± 1195 Identification <Id> [0..1] 1195 {Or OrganisationIdentification <OrgId> [1..1] 1196 AnyBIC <AnyBIC> [0..1] IdentifierSet C4 1197 LEI <LEI> [0..1] IdentifierSet 1197 Other <Othr> [0..*] 1197 Identification <Id> [1..1] Text 1198 SchemeName <SchmeNm> [0..1] 1198 {Or Code <Cd> [1..1] CodeSet 1198 Or} Proprietary <Prtry> [1..1] Text 1198 Issuer <Issr> [0..1] Text 1198 Or} PrivateIdentification <PrvtId> [1..1] 1198 DateAndPlaceOfBirth <DtAndPlcOfBirth> [0..1] 1199 BirthDate <BirthDt> [1..1] Date 1199 ProvinceOfBirth <PrvcOfBirth> [0..1] Text 1199 CityOfBirth <CityOfBirth> [1..1] Text 1200 CountryOfBirth <CtryOfBirth> [1..1] CodeSet C10 1200 Other <Othr> [0..*] 1200 Identification <Id> [1..1] Text 1200 SchemeName <SchmeNm> [0..1] 1200 {Or Code <Cd> [1..1] CodeSet 1201 Or} Proprietary <Prtry> [1..1] Text 1201 Issuer <Issr> [0..1] Text 1201 CountryOfResidence <CtryOfRes> [0..1] CodeSet C10 1201 ContactDetails <CtctDtls> [0..1] ± 1201

#### 6.4.2.41 InstructionForCreditorAgent <InstrForCdtrAgt>

Presence: [0..*] Definition: Further information related to the processing of the payment instruction, provided by the initiating party, and intended for the creditor agent.

Payments Clearing and Settlement - Maintenance 2025 - 771 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

InstructionForCreditorAgent <InstrForCdtrAgt> contains the following elements (see "InstructionForCreditorAgent3" on page 1203 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Code <Cd> [0..1] CodeSet 1203 InstructionInformation <InstrInf> [0..1] Text 1203

#### 6.4.2.42 InstructionForNextAgent <InstrForNxtAgt>

Presence: [0..*] Definition: Further information related to the processing of the payment instruction that may need to be acted upon by the next agent. Usage: The next agent may not be the creditor agent. The instruction can relate to a level of service, can be an instruction that has to be executed by the agent, or can be information required by the next agent. InstructionForNextAgent <InstrForNxtAgt> contains the following InstructionForNextAgent1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Code <Cd> [0..1] CodeSet 772 InstructionInformation <InstrInf> [0..1] Text 772

#### 6.4.2.42.1 Code <Cd>

Presence: [0..1] Definition: Coded information related to the processing of the payment instruction, provided by the initiating party, and intended for the next agent in the payment chain. Datatype: "Instruction4Code" on page 1234

CodeName Name Definition PHOA PhoneNextAgent Please advise/contact next agent by phone. TELA TelecomNextAgent Please advise/contact next agent by the most efficient means of telecommunication.

#### 6.4.2.42.2 InstructionInformation <InstrInf>

Presence: [0..1] Definition: Further information complementing the coded instruction or instruction to the next agent that is bilaterally agreed or specific to a user community. Datatype: "Max140Text" on page 1244

#### 6.4.2.43 Purpose <Purp>

Presence: [0..1]

Payments Clearing and Settlement - Maintenance 2025 - 772 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Underlying reason for the payment transaction. Usage: Purpose is used by the end-customers, that is initiating party, (ultimate) debtor, (ultimate) creditor to provide information concerning the nature of the payment. Purpose is a content element, which is not used for processing by any of the agents involved in the payment chain. Purpose <Purp> contains one of the following elements (see "Purpose2Choice" on page 1191 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 1191 Or} Proprietary <Prtry> [1..1] Text 1191

#### 6.4.2.44 RegulatoryReporting <RgltryRptg>

Presence: [0..10] Definition: Information needed due to regulatory and statutory requirements. RegulatoryReporting <RgltryRptg> contains the following elements (see "RegulatoryReporting10" on page 1216 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. DebitCreditReportingIndicator <DbtCdtRptgInd> [1..1] CodeSet 1217 Authority <Authrty> [0..1] 1217 Name <Nm> [0..1] Text 1218 Country <Ctry> [0..1] CodeSet C10 1218 Details <Dtls> [0..*] C40 1218 Type <Tp> [0..1] 1219 {Or Code <Cd> [1..1] CodeSet 1219 Or} Proprietary <Prtry> [1..1] Text 1219 Date <Dt> [0..1] Date 1219 Country <Ctry> [0..1] CodeSet C10 1219 ReportingCode <RptgCd> [0..1] Text 1219 Amount <Amt> [0..1] Amount C2, C12 1220 Information <Inf> [0..*] Text 1220

#### 6.4.2.45 Tax <Tax>

Presence: [0..1] Definition: Provides details on the tax.

Payments Clearing and Settlement - Maintenance 2025 - 773 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Tax <Tax> contains the following TaxData1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Creditor <Cdtr> [0..1] ± 775 Debtor <Dbtr> [0..1] ± 775 UltimateDebtor <UltmtDbtr> [0..1] ± 775 AdministrationZone <AdmstnZone> [0..1] Text 776 ReferenceNumber <RefNb> [0..1] Text 776 Method <Mtd> [0..1] Text 776 TotalTaxableBaseAmount <TtlTaxblBaseAmt> [0..1] Amount C2, C12 776 TotalTaxAmount <TtlTaxAmt> [0..1] Amount C2, C12 777 Date <Dt> [0..1] Date 777 SequenceNumber <SeqNb> [0..1] Quantity 777 Record <Rcrd> [0..*] 777 Type <Tp> [0..1] Text 778 Category <Ctgy> [0..1] Text 778 CategoryDetails <CtgyDtls> [0..1] Text 778 DebtorStatus <DbtrSts> [0..1] Text 779 CertificateIdentification <CertId> [0..1] Text 779 FormsCode <FrmsCd> [0..1] Text 779 Period <Prd> [0..1] 779 Year <Yr> [0..1] Year 779 Type <Tp> [0..1] CodeSet 779 FromToDate <FrToDt> [0..1] ± 780 TaxAmount <TaxAmt> [0..1] 781 Rate <Rate> [0..1] Rate 781 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 781 TotalAmount <TtlAmt> [0..1] Amount C2, C12 781 Details <Dtls> [0..*] 782 Period <Prd> [0..1] 782 Year <Yr> [0..1] Year 782 Type <Tp> [0..1] CodeSet 783 FromToDate <FrToDt> [0..1] ± 783 Amount <Amt> [1..1] Amount C2, C12 784

Payments Clearing and Settlement - Maintenance 2025 - 774 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

AdditionalInformation <AddtlInf> [0..1] Text 784

#### 6.4.2.45.1 Creditor <Cdtr>

Presence: [0..1] Definition: Party on the credit side of the transaction to which the tax applies. Creditor <Cdtr> contains the following elements (see "TaxParty1" on page 1222 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. TaxIdentification <TaxId> [0..1] Text 1222 RegistrationIdentification <RegnId> [0..1] Text 1222 TaxType <TaxTp> [0..1] Text 1222

#### 6.4.2.45.2 Debtor <Dbtr>

Presence: [0..1] Definition: Party on the debit side of the transaction to which the tax applies. Debtor <Dbtr> contains the following elements (see "TaxParty2" on page 1221 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. TaxIdentification <TaxId> [0..1] Text 1221 RegistrationIdentification <RegnId> [0..1] Text 1221 TaxType <TaxTp> [0..1] Text 1221 Authorisation <Authstn> [0..1] 1221 Title <Titl> [0..1] Text 1222 Name <Nm> [0..1] Text 1222

#### 6.4.2.45.3 UltimateDebtor <UltmtDbtr>

Presence: [0..1] Definition: Ultimate party that owes an amount of money to the (ultimate) creditor, in this case, to the taxing authority.

Payments Clearing and Settlement - Maintenance 2025 - 775 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

UltimateDebtor <UltmtDbtr> contains the following elements (see "TaxParty2" on page 1221 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. TaxIdentification <TaxId> [0..1] Text 1221 RegistrationIdentification <RegnId> [0..1] Text 1221 TaxType <TaxTp> [0..1] Text 1221 Authorisation <Authstn> [0..1] 1221 Title <Titl> [0..1] Text 1222 Name <Nm> [0..1] Text 1222

#### 6.4.2.45.4 AdministrationZone <AdmstnZone>

Presence: [0..1] Definition: Territorial part of a country to which the tax payment is related. Datatype: "Max35Text" on page 1246

#### 6.4.2.45.5 ReferenceNumber <RefNb>

Presence: [0..1] Definition: Tax reference information that is specific to a taxing agency. Datatype: "Max140Text" on page 1244

#### 6.4.2.45.6 Method <Mtd>

Presence: [0..1] Definition: Method used to indicate the underlying business or how the tax is paid. Datatype: "Max35Text" on page 1246

#### 6.4.2.45.7 TotalTaxableBaseAmount <TtlTaxblBaseAmt>

Presence: [0..1] Definition: Total amount of money on which the tax is based. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217.

Payments Clearing and Settlement - Maintenance 2025 - 776 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Note: The decimal separator is a dot.

#### 6.4.2.45.8 TotalTaxAmount <TtlTaxAmt>

Presence: [0..1] Definition: Total amount of money as result of the calculation of the tax. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot.

#### 6.4.2.45.9 Date <Dt>

Presence: [0..1] Definition: Date by which tax is due. Datatype: "ISODate" on page 1239

#### 6.4.2.45.10 SequenceNumber <SeqNb>

Presence: [0..1] Definition: Sequential number of the tax report. Datatype: "Number" on page 1242

#### 6.4.2.45.11 Record <Rcrd>

Presence: [0..*] Definition: Record of tax details.

Payments Clearing and Settlement - Maintenance 2025 - 777 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Record <Rcrd> contains the following TaxRecord3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Type <Tp> [0..1] Text 778 Category <Ctgy> [0..1] Text 778 CategoryDetails <CtgyDtls> [0..1] Text 778 DebtorStatus <DbtrSts> [0..1] Text 779 CertificateIdentification <CertId> [0..1] Text 779 FormsCode <FrmsCd> [0..1] Text 779 Period <Prd> [0..1] 779 Year <Yr> [0..1] Year 779 Type <Tp> [0..1] CodeSet 779 FromToDate <FrToDt> [0..1] ± 780 TaxAmount <TaxAmt> [0..1] 781 Rate <Rate> [0..1] Rate 781 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 781 TotalAmount <TtlAmt> [0..1] Amount C2, C12 781 Details <Dtls> [0..*] 782 Period <Prd> [0..1] 782 Year <Yr> [0..1] Year 782 Type <Tp> [0..1] CodeSet 783 FromToDate <FrToDt> [0..1] ± 783 Amount <Amt> [1..1] Amount C2, C12 784 AdditionalInformation <AddtlInf> [0..1] Text 784

6.4.2.45.11.1 Type <Tp> Presence: [0..1] Definition: High level code to identify the type of tax details. Datatype: "Max35Text" on page 1246 6.4.2.45.11.2 Category <Ctgy> Presence: [0..1] Definition: Specifies the tax code as published by the tax authority. Datatype: "Max35Text" on page 1246 6.4.2.45.11.3 CategoryDetails <CtgyDtls> Presence: [0..1]

Payments Clearing and Settlement - Maintenance 2025 - 778 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Provides further details of the category tax code. Datatype: "Max35Text" on page 1246 6.4.2.45.11.4 DebtorStatus <DbtrSts> Presence: [0..1] Definition: Code provided by local authority to identify the status of the party that has drawn up the settlement document. Datatype: "Max35Text" on page 1246 6.4.2.45.11.5 CertificateIdentification <CertId> Presence: [0..1] Definition: Identification number of the tax report as assigned by the taxing authority. Datatype: "Max35Text" on page 1246 6.4.2.45.11.6 FormsCode <FrmsCd> Presence: [0..1] Definition: Identifies, in a coded form, on which template the tax report is to be provided. Datatype: "Max35Text" on page 1246 6.4.2.45.11.7 Period <Prd> Presence: [0..1] Definition: Set of elements used to provide details on the period of time related to the tax payment. Period <Prd> contains the following TaxPeriod3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Year <Yr> [0..1] Year 779 Type <Tp> [0..1] CodeSet 779 FromToDate <FrToDt> [0..1] ± 780

6.4.2.45.11.7.1 Year <Yr> Presence: [0..1] Definition: Year related to the tax payment. Datatype: "ISOYear" on page 1247 6.4.2.45.11.7.2 Type <Tp> Presence: [0..1] Definition: Identification of the period related to the tax payment. Datatype: "TaxRecordPeriod1Code" on page 1238

CodeName Name Definition MM01 FirstMonth Tax is related to the second month of the period.

Payments Clearing and Settlement - Maintenance 2025 - 779 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 CodeName Name Definition MM02 SecondMonth Tax is related to the first month of the period.

MM03 ThirdMonth Tax is related to the third month of the period. MM04 FourthMonth Tax is related to the fourth month of the period. MM05 FifthMonth Tax is related to the fifth month of the period. MM06 SixthMonth Tax is related to the sixth month of the period. MM07 SeventhMonth Tax is related to the seventh month of the period. MM08 EighthMonth Tax is related to the eighth month of the period. MM09 NinthMonth Tax is related to the ninth month of the period. MM10 TenthMonth Tax is related to the tenth month of the period. MM11 EleventhMonth Tax is related to the eleventh month of the period. MM12 TwelfthMonth Tax is related to the twelfth month of the period. QTR1 FirstQuarter Tax is related to the first quarter of the period. QTR2 SecondQuarter Tax is related to the second quarter of the period. QTR3 ThirdQuarter Tax is related to the third quarter of the period. QTR4 FourthQuarter Tax is related to the forth quarter of the period. HLF1 FirstHalf Tax is related to the first half of the period. HLF2 SecondHalf Tax is related to the second half of the period.

6.4.2.45.11.7.3 FromToDate <FrToDt> Presence: [0..1] Definition: Range of time between a start date and an end date for which the tax report is provided. FromToDate <FrToDt> contains the following elements (see "DatePeriod2" on page 1168 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FromDate <FrDt> [1..1] Date 1168 ToDate <ToDt> [1..1] Date 1168

Payments Clearing and Settlement - Maintenance 2025 - 780 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

6.4.2.45.11.8 TaxAmount <TaxAmt> Presence: [0..1] Definition: Set of elements used to provide information on the amount of the tax record. TaxAmount <TaxAmt> contains the following TaxAmount3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Rate <Rate> [0..1] Rate 781 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 781 TotalAmount <TtlAmt> [0..1] Amount C2, C12 781 Details <Dtls> [0..*] 782 Period <Prd> [0..1] 782 Year <Yr> [0..1] Year 782 Type <Tp> [0..1] CodeSet 783 FromToDate <FrToDt> [0..1] ± 783 Amount <Amt> [1..1] Amount C2, C12 784

6.4.2.45.11.8.1 Rate <Rate> Presence: [0..1] Definition: Rate used to calculate the tax. Datatype: "PercentageRate" on page 1243 6.4.2.45.11.8.2 TaxableBaseAmount <TaxblBaseAmt> Presence: [0..1] Definition: Amount of money on which the tax is based. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.45.11.8.3 TotalAmount <TtlAmt> Presence: [0..1]

Payments Clearing and Settlement - Maintenance 2025 - 781 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Total amount that is the result of the calculation of the tax for the record. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.45.11.8.4 Details <Dtls> Presence: [0..*] Definition: Set of elements used to provide details on the tax period and amount. Details <Dtls> contains the following TaxRecordDetails3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Period <Prd> [0..1] 782 Year <Yr> [0..1] Year 782 Type <Tp> [0..1] CodeSet 783 FromToDate <FrToDt> [0..1] ± 783 Amount <Amt> [1..1] Amount C2, C12 784

6.4.2.45.11.8.4.1 Period <Prd> Presence: [0..1] Definition: Set of elements used to provide details on the period of time related to the tax payment. Period <Prd> contains the following TaxPeriod3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Year <Yr> [0..1] Year 782 Type <Tp> [0..1] CodeSet 783 FromToDate <FrToDt> [0..1] ± 783

6.4.2.45.11.8.4.1.1 Year <Yr> Presence: [0..1] Definition: Year related to the tax payment.

Payments Clearing and Settlement - Maintenance 2025 - 782 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Datatype: "ISOYear" on page 1247 6.4.2.45.11.8.4.1.2 Type <Tp> Presence: [0..1] Definition: Identification of the period related to the tax payment. Datatype: "TaxRecordPeriod1Code" on page 1238

CodeName Name Definition MM01 FirstMonth Tax is related to the second month of the period. MM02 SecondMonth Tax is related to the first month of the period. MM03 ThirdMonth Tax is related to the third month of the period. MM04 FourthMonth Tax is related to the fourth month of the period. MM05 FifthMonth Tax is related to the fifth month of the period. MM06 SixthMonth Tax is related to the sixth month of the period. MM07 SeventhMonth Tax is related to the seventh month of the period. MM08 EighthMonth Tax is related to the eighth month of the period. MM09 NinthMonth Tax is related to the ninth month of the period. MM10 TenthMonth Tax is related to the tenth month of the period. MM11 EleventhMonth Tax is related to the eleventh month of the period. MM12 TwelfthMonth Tax is related to the twelfth month of the period. QTR1 FirstQuarter Tax is related to the first quarter of the period. QTR2 SecondQuarter Tax is related to the second quarter of the period. QTR3 ThirdQuarter Tax is related to the third quarter of the period. QTR4 FourthQuarter Tax is related to the forth quarter of the period. HLF1 FirstHalf Tax is related to the first half of the period. HLF2 SecondHalf Tax is related to the second half of the period.

6.4.2.45.11.8.4.1.3 FromToDate <FrToDt> Presence: [0..1]

Payments Clearing and Settlement - Maintenance 2025 - 783 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Range of time between a start date and an end date for which the tax report is provided. FromToDate <FrToDt> contains the following elements (see "DatePeriod2" on page 1168 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FromDate <FrDt> [1..1] Date 1168 ToDate <ToDt> [1..1] Date 1168

6.4.2.45.11.8.4.2 Amount <Amt> Presence: [1..1] Definition: Underlying tax amount related to the specified period. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.45.11.9 AdditionalInformation <AddtlInf> Presence: [0..1] Definition: Further details of the tax record. Datatype: "Max140Text" on page 1244

#### 6.4.2.46 RelatedRemittanceInformation <RltdRmtInf>

Presence: [0..10] Definition: Provides information related to the handling of the remittance information by any of the agents in the transaction processing chain.

Payments Clearing and Settlement - Maintenance 2025 - 784 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

RelatedRemittanceInformation <RltdRmtInf> contains the following RemittanceLocation8 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. RemittanceIdentification <RmtId> [0..1] Text 785 RemittanceLocationDetails <RmtLctnDtls> [0..*] 785 Method <Mtd> [1..1] CodeSet 785 ElectronicAddress <ElctrncAdr> [0..1] Text 786 PostalAddress <PstlAdr> [0..1] 786 Name <Nm> [1..1] Text 786 Address <Adr> [1..1] ± 786

#### 6.4.2.46.1 RemittanceIdentification <RmtId>

Presence: [0..1] Definition: Unique identification, as assigned by the initiating party, to unambiguously identify the remittance information sent separately from the payment instruction, such as a remittance advice. Datatype: "Max35Text" on page 1246

#### 6.4.2.46.2 RemittanceLocationDetails <RmtLctnDtls>

Presence: [0..*] Definition: Set of elements used to provide information on the location and/or delivery of the remittance information. RemittanceLocationDetails <RmtLctnDtls> contains the following RemittanceLocationData2 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Method <Mtd> [1..1] CodeSet 785 ElectronicAddress <ElctrncAdr> [0..1] Text 786 PostalAddress <PstlAdr> [0..1] 786 Name <Nm> [1..1] Text 786 Address <Adr> [1..1] ± 786

6.4.2.46.2.1 Method <Mtd> Presence: [1..1] Definition: Method used to deliver the remittance advice information. Datatype: "RemittanceLocationMethod2Code" on page 1236

CodeName Name Definition FAXI Fax Remittance advice information must be faxed.

Payments Clearing and Settlement - Maintenance 2025 - 785 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 CodeName Name Definition EDIC ElectronicDataInterchange Remittance advice information must be sent through Electronic Data Interchange (EDI).

URID UniformResourceIdentifier Remittance advice information needs to be sent to a Uniform Resource Identifier (URI). URI is a compact string of characters that uniquely identify an abstract or physical resource. URI's are the super-set of identifiers, such as URLs, email addresses, ftp sites, etc, and as such, provide the syntax for all of the identification schemes. EMAL EMail Remittance advice information must be sent through e-mail. POST Post Remittance advice information must be sent through postal services. SMSM SMS Remittance advice information must be sent through by phone as a short message service (SMS).

6.4.2.46.2.2 ElectronicAddress <ElctrncAdr> Presence: [0..1] Definition: Electronic address to which an agent is to send the remittance information. Datatype: "Max2048Text" on page 1245 6.4.2.46.2.3 PostalAddress <PstlAdr> Presence: [0..1] Definition: Postal address to which an agent is to send the remittance information. PostalAddress <PstlAdr> contains the following NameAndAddress18 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [1..1] Text 786 Address <Adr> [1..1] ± 786

6.4.2.46.2.3.1 Name <Nm> Presence: [1..1] Definition: Name by which a party is known and is usually used to identify that party. Datatype: "Max140Text" on page 1244 6.4.2.46.2.3.2 Address <Adr> Presence: [1..1] Definition: Postal address of a party.

Payments Clearing and Settlement - Maintenance 2025 - 786 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Address <Adr> contains the following elements (see "PostalAddress27" on page 1213 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. AddressType <AdrTp> [0..1] 1213 {Or Code <Cd> [1..1] CodeSet 1214 Or} Proprietary <Prtry> [1..1] ± 1214 CareOf <CareOf> [0..1] Text 1214 Department <Dept> [0..1] Text 1214 SubDepartment <SubDept> [0..1] Text 1214 StreetName <StrtNm> [0..1] Text 1215 BuildingNumber <BldgNb> [0..1] Text 1215 BuildingName <BldgNm> [0..1] Text 1215 Floor <Flr> [0..1] Text 1215 UnitNumber <UnitNb> [0..1] Text 1215 PostBox <PstBx> [0..1] Text 1215 Room <Room> [0..1] Text 1215 PostCode <PstCd> [0..1] Text 1215 TownName <TwnNm> [0..1] Text 1216 TownLocationName <TwnLctnNm> [0..1] Text 1216 DistrictName <DstrctNm> [0..1] Text 1216 CountrySubDivision <CtrySubDvsn> [0..1] Text 1216 Country <Ctry> [0..1] CodeSet C10 1216 AddressLine <AdrLine> [0..7] Text 1216

#### 6.4.2.47 RemittanceInformation <RmtInf>

Presence: [0..1] Definition: Information supplied to enable the matching of an entry with the items that the transfer is intended to settle, such as commercial invoices in an accounts' receivable system.

Payments Clearing and Settlement - Maintenance 2025 - 787 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

RemittanceInformation <RmtInf> contains the following RemittanceInformation26 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Unstructured <Ustrd> [0..*] Text 791 Structured <Strd> [0..*] 791 ReferredDocumentInformation <RfrdDocInf> [0..*] 795 Type <Tp> [0..1] 797 CodeOrProprietary <CdOrPrtry> [1..1] 797 {Or Code <Cd> [1..1] CodeSet 797 Or} Proprietary <Prtry> [1..1] Text 797 Issuer <Issr> [0..1] Text 797 Number <Nb> [0..1] Text 798 RelatedDate <RltdDt> [0..1] 798 Type <Tp> [1..1] 798 {Or Code <Cd> [1..1] CodeSet 798 Or} Proprietary <Prtry> [1..1] Text 798 Date <Dt> [1..1] Date 798 LineDetails <LineDtls> [0..*] 799 Identification <Id> [1..*] 799 Type <Tp> [0..1] 800 CodeOrProprietary <CdOrPrtry> [1..1] 800 {Or Code <Cd> [1..1] CodeSet 800 Or} Proprietary <Prtry> [1..1] Text 800 Issuer <Issr> [0..1] Text 801 Number <Nb> [0..1] Text 801 RelatedDate <RltdDt> [0..1] Date 801 Description <Desc> [0..1] Text 801 Amount <Amt> [0..1] C39 801 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 802 Type <Tp> [1..1] 802 {Or Code <Cd> [1..1] CodeSet 803 Or} Proprietary <Prtry> [1..1] Text 803 Amount <Amt> [1..1] Amount C2, C12 803

Payments Clearing and Settlement - Maintenance 2025 - 788 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

AdjustmentAmountAndReason [0..*] 803 <AdjstmntAmtAndRsn> Amount <Amt> [1..1] Amount C2, C12 803 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 804 Reason <Rsn> [0..1] Text 804 AdditionalInformation <AddtlInf> [0..1] Text 804 ReferredDocumentAmount <RfrdDocAmt> [0..1] C39 804 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 805 Type <Tp> [1..1] 805 {Or Code <Cd> [1..1] CodeSet 806 Or} Proprietary <Prtry> [1..1] Text 806 Amount <Amt> [1..1] Amount C2, C12 806 AdjustmentAmountAndReason [0..*] 806 <AdjstmntAmtAndRsn> Amount <Amt> [1..1] Amount C2, C12 806 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 807 Reason <Rsn> [0..1] Text 807 AdditionalInformation <AddtlInf> [0..1] Text 807 CreditorReferenceInformation <CdtrRefInf> [0..1] 807 Type <Tp> [0..1] 808 CodeOrProprietary <CdOrPrtry> [1..1] 808 {Or Code <Cd> [1..1] CodeSet 808 Or} Proprietary <Prtry> [1..1] Text 808 Issuer <Issr> [0..1] Text 809 Reference <Ref> [0..1] Text 809 Invoicer <Invcr> [0..1] ± 809 Invoicee <Invcee> [0..1] ± 810 TaxRemittance <TaxRmt> [0..1] 811 Creditor <Cdtr> [0..1] ± 813 Debtor <Dbtr> [0..1] ± 813 UltimateDebtor <UltmtDbtr> [0..1] ± 813 AdministrationZone <AdmstnZone> [0..1] Text 814 ReferenceNumber <RefNb> [0..1] Text 814

Payments Clearing and Settlement - Maintenance 2025 - 789 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

Method <Mtd> [0..1] Text 814 TotalTaxableBaseAmount <TtlTaxblBaseAmt> [0..1] Amount C2, C12 814 TotalTaxAmount <TtlTaxAmt> [0..1] Amount C2, C12 815 Date <Dt> [0..1] Date 815 SequenceNumber <SeqNb> [0..1] Quantity 815 Record <Rcrd> [0..*] 815 Type <Tp> [0..1] Text 816 Category <Ctgy> [0..1] Text 816 CategoryDetails <CtgyDtls> [0..1] Text 816 DebtorStatus <DbtrSts> [0..1] Text 817 CertificateIdentification <CertId> [0..1] Text 817 FormsCode <FrmsCd> [0..1] Text 817 Period <Prd> [0..1] 817 Year <Yr> [0..1] Year 817 Type <Tp> [0..1] CodeSet 817 FromToDate <FrToDt> [0..1] ± 818 TaxAmount <TaxAmt> [0..1] 819 Rate <Rate> [0..1] Rate 819 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 819 TotalAmount <TtlAmt> [0..1] Amount C2, C12 819 Details <Dtls> [0..*] 820 Period <Prd> [0..1] 820 Year <Yr> [0..1] Year 820 Type <Tp> [0..1] CodeSet 821 FromToDate <FrToDt> [0..1] ± 821 Amount <Amt> [1..1] Amount C2, C12 822 AdditionalInformation <AddtlInf> [0..1] Text 822 GarnishmentRemittance <GrnshmtRmt> [0..1] 822 Type <Tp> [1..1] 823 CodeOrProprietary <CdOrPrtry> [1..1] 823 {Or Code <Cd> [1..1] CodeSet 824

Payments Clearing and Settlement - Maintenance 2025 - 790 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

Or} Proprietary <Prtry> [1..1] Text 824 Issuer <Issr> [0..1] Text 824 Garnishee <Grnshee> [0..1] ± 824 GarnishmentAdministrator <GrnshmtAdmstr> [0..1] ± 825 ReferenceNumber <RefNb> [0..1] Text 826 Date <Dt> [0..1] Date 827 RemittedAmount <RmtdAmt> [0..1] Amount C2, C12 827 FamilyMedicalInsuranceIndicator [0..1] Indicator 827 <FmlyMdclInsrncInd> EmployeeTerminationIndicator [0..1] Indicator 827 <MplyeeTermntnInd> SecuritiesData <SctiesData> [0..*] 827 UniqueTransactionIdentifier <UnqTxIdr> [1..1] IdentifierSet 828 Amount <Amt> [0..1] Amount C1, C11 828 AdditionalRemittanceInformation <AddtlRmtInf> [0..3] Text 828

#### 6.4.2.47.1 Unstructured <Ustrd>

Presence: [0..*] Definition: Information supplied to enable the matching/reconciliation of an entry with the items that the payment is intended to settle, such as commercial invoices in an accounts' receivable system, in an unstructured form. Datatype: "Max140Text" on page 1244

#### 6.4.2.47.2 Structured <Strd>

Presence: [0..*] Definition: Information supplied to enable the matching/reconciliation of an entry with the items that the payment is intended to settle, such as commercial invoices in an accounts' receivable system, in a structured form.

Payments Clearing and Settlement - Maintenance 2025 - 791 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Structured <Strd> contains the following StructuredRemittanceInformation22 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. ReferredDocumentInformation <RfrdDocInf> [0..*] 795 Type <Tp> [0..1] 797 CodeOrProprietary <CdOrPrtry> [1..1] 797 {Or Code <Cd> [1..1] CodeSet 797 Or} Proprietary <Prtry> [1..1] Text 797 Issuer <Issr> [0..1] Text 797 Number <Nb> [0..1] Text 798 RelatedDate <RltdDt> [0..1] 798 Type <Tp> [1..1] 798 {Or Code <Cd> [1..1] CodeSet 798 Or} Proprietary <Prtry> [1..1] Text 798 Date <Dt> [1..1] Date 798 LineDetails <LineDtls> [0..*] 799 Identification <Id> [1..*] 799 Type <Tp> [0..1] 800 CodeOrProprietary <CdOrPrtry> [1..1] 800 {Or Code <Cd> [1..1] CodeSet 800 Or} Proprietary <Prtry> [1..1] Text 800 Issuer <Issr> [0..1] Text 801 Number <Nb> [0..1] Text 801 RelatedDate <RltdDt> [0..1] Date 801 Description <Desc> [0..1] Text 801 Amount <Amt> [0..1] C39 801 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 802 Type <Tp> [1..1] 802 {Or Code <Cd> [1..1] CodeSet 803 Or} Proprietary <Prtry> [1..1] Text 803 Amount <Amt> [1..1] Amount C2, C12 803 AdjustmentAmountAndReason [0..*] 803 <AdjstmntAmtAndRsn> Amount <Amt> [1..1] Amount C2, C12 803

Payments Clearing and Settlement - Maintenance 2025 - 792 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 804 Reason <Rsn> [0..1] Text 804 AdditionalInformation <AddtlInf> [0..1] Text 804 ReferredDocumentAmount <RfrdDocAmt> [0..1] C39 804 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 805 Type <Tp> [1..1] 805 {Or Code <Cd> [1..1] CodeSet 806 Or} Proprietary <Prtry> [1..1] Text 806 Amount <Amt> [1..1] Amount C2, C12 806 AdjustmentAmountAndReason [0..*] 806 <AdjstmntAmtAndRsn> Amount <Amt> [1..1] Amount C2, C12 806 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 807 Reason <Rsn> [0..1] Text 807 AdditionalInformation <AddtlInf> [0..1] Text 807 CreditorReferenceInformation <CdtrRefInf> [0..1] 807 Type <Tp> [0..1] 808 CodeOrProprietary <CdOrPrtry> [1..1] 808 {Or Code <Cd> [1..1] CodeSet 808 Or} Proprietary <Prtry> [1..1] Text 808 Issuer <Issr> [0..1] Text 809 Reference <Ref> [0..1] Text 809 Invoicer <Invcr> [0..1] ± 809 Invoicee <Invcee> [0..1] ± 810 TaxRemittance <TaxRmt> [0..1] 811 Creditor <Cdtr> [0..1] ± 813 Debtor <Dbtr> [0..1] ± 813 UltimateDebtor <UltmtDbtr> [0..1] ± 813 AdministrationZone <AdmstnZone> [0..1] Text 814 ReferenceNumber <RefNb> [0..1] Text 814 Method <Mtd> [0..1] Text 814 TotalTaxableBaseAmount <TtlTaxblBaseAmt> [0..1] Amount C2, C12 814

Payments Clearing and Settlement - Maintenance 2025 - 793 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

TotalTaxAmount <TtlTaxAmt> [0..1] Amount C2, C12 815 Date <Dt> [0..1] Date 815 SequenceNumber <SeqNb> [0..1] Quantity 815 Record <Rcrd> [0..*] 815 Type <Tp> [0..1] Text 816 Category <Ctgy> [0..1] Text 816 CategoryDetails <CtgyDtls> [0..1] Text 816 DebtorStatus <DbtrSts> [0..1] Text 817 CertificateIdentification <CertId> [0..1] Text 817 FormsCode <FrmsCd> [0..1] Text 817 Period <Prd> [0..1] 817 Year <Yr> [0..1] Year 817 Type <Tp> [0..1] CodeSet 817 FromToDate <FrToDt> [0..1] ± 818 TaxAmount <TaxAmt> [0..1] 819 Rate <Rate> [0..1] Rate 819 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 819 TotalAmount <TtlAmt> [0..1] Amount C2, C12 819 Details <Dtls> [0..*] 820 Period <Prd> [0..1] 820 Year <Yr> [0..1] Year 820 Type <Tp> [0..1] CodeSet 821 FromToDate <FrToDt> [0..1] ± 821 Amount <Amt> [1..1] Amount C2, C12 822 AdditionalInformation <AddtlInf> [0..1] Text 822 GarnishmentRemittance <GrnshmtRmt> [0..1] 822 Type <Tp> [1..1] 823 CodeOrProprietary <CdOrPrtry> [1..1] 823 {Or Code <Cd> [1..1] CodeSet 824 Or} Proprietary <Prtry> [1..1] Text 824 Issuer <Issr> [0..1] Text 824

Payments Clearing and Settlement - Maintenance 2025 - 794 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

Garnishee <Grnshee> [0..1] ± 824 GarnishmentAdministrator <GrnshmtAdmstr> [0..1] ± 825 ReferenceNumber <RefNb> [0..1] Text 826 Date <Dt> [0..1] Date 827 RemittedAmount <RmtdAmt> [0..1] Amount C2, C12 827 FamilyMedicalInsuranceIndicator [0..1] Indicator 827 <FmlyMdclInsrncInd> EmployeeTerminationIndicator <MplyeeTermntnInd> [0..1] Indicator 827 SecuritiesData <SctiesData> [0..*] 827 UniqueTransactionIdentifier <UnqTxIdr> [1..1] IdentifierSet 828 Amount <Amt> [0..1] Amount C1, C11 828 AdditionalRemittanceInformation <AddtlRmtInf> [0..3] Text 828

6.4.2.47.2.1 ReferredDocumentInformation <RfrdDocInf> Presence: [0..*] Definition: Provides the identification and the content of the referred document.

Payments Clearing and Settlement - Maintenance 2025 - 795 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

ReferredDocumentInformation <RfrdDocInf> contains the following ReferredDocumentInformation8 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Type <Tp> [0..1] 797 CodeOrProprietary <CdOrPrtry> [1..1] 797 {Or Code <Cd> [1..1] CodeSet 797 Or} Proprietary <Prtry> [1..1] Text 797 Issuer <Issr> [0..1] Text 797 Number <Nb> [0..1] Text 798 RelatedDate <RltdDt> [0..1] 798 Type <Tp> [1..1] 798 {Or Code <Cd> [1..1] CodeSet 798 Or} Proprietary <Prtry> [1..1] Text 798 Date <Dt> [1..1] Date 798 LineDetails <LineDtls> [0..*] 799 Identification <Id> [1..*] 799 Type <Tp> [0..1] 800 CodeOrProprietary <CdOrPrtry> [1..1] 800 {Or Code <Cd> [1..1] CodeSet 800 Or} Proprietary <Prtry> [1..1] Text 800 Issuer <Issr> [0..1] Text 801 Number <Nb> [0..1] Text 801 RelatedDate <RltdDt> [0..1] Date 801 Description <Desc> [0..1] Text 801 Amount <Amt> [0..1] C39 801 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 802 Type <Tp> [1..1] 802 {Or Code <Cd> [1..1] CodeSet 803 Or} Proprietary <Prtry> [1..1] Text 803 Amount <Amt> [1..1] Amount C2, C12 803 AdjustmentAmountAndReason [0..*] 803 <AdjstmntAmtAndRsn> Amount <Amt> [1..1] Amount C2, C12 803 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 804

Payments Clearing and Settlement - Maintenance 2025 - 796 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

Reason <Rsn> [0..1] Text 804 AdditionalInformation <AddtlInf> [0..1] Text 804

6.4.2.47.2.1.1 Type <Tp> Presence: [0..1] Definition: Specifies the type of referred document. Type <Tp> contains the following DocumentType1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. CodeOrProprietary <CdOrPrtry> [1..1] 797 {Or Code <Cd> [1..1] CodeSet 797 Or} Proprietary <Prtry> [1..1] Text 797 Issuer <Issr> [0..1] Text 797

6.4.2.47.2.1.1.1 CodeOrProprietary <CdOrPrtry> Presence: [1..1] Definition: Coded or proprietary format referred document type. CodeOrProprietary <CdOrPrtry> contains one of the following DocumentType2Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 797 Or} Proprietary <Prtry> [1..1] Text 797

6.4.2.47.2.1.1.1.1 Code <Cd> Presence: [1..1] Definition: Type of remittance document, as published in an external document type code set. Datatype: "ExternalDocumentType1Code" on page 1230 6.4.2.47.2.1.1.1.2 Proprietary <Prtry> Presence: [1..1] Definition: Type of remittance document, in a proprietary form. Datatype: "Max35Text" on page 1246 6.4.2.47.2.1.1.2 Issuer <Issr> Presence: [0..1] Definition: Identification of the issuer of the reference document type. Datatype: "Max35Text" on page 1246

Payments Clearing and Settlement - Maintenance 2025 - 797 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

6.4.2.47.2.1.2 Number <Nb> Presence: [0..1] Definition: Unique and unambiguous identification of the referred document. Datatype: "Max35Text" on page 1246 6.4.2.47.2.1.3 RelatedDate <RltdDt> Presence: [0..1] Definition: Date and date type associated with the referred document. RelatedDate <RltdDt> contains the following DateAndType1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Type <Tp> [1..1] 798 {Or Code <Cd> [1..1] CodeSet 798 Or} Proprietary <Prtry> [1..1] Text 798 Date <Dt> [1..1] Date 798

6.4.2.47.2.1.3.1 Type <Tp> Presence: [1..1] Definition: Type of date associated with the referred document. Type <Tp> contains one of the following DateType2Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 798 Or} Proprietary <Prtry> [1..1] Text 798

6.4.2.47.2.1.3.1.1 Code <Cd> Presence: [1..1] Definition: Specifies the date type, as published in an external date type code set. Datatype: "ExternalDateType1Code" on page 1229 6.4.2.47.2.1.3.1.2 Proprietary <Prtry> Presence: [1..1] Definition: Specifies the date type, in a free-text form. Datatype: "Max35Text" on page 1246 6.4.2.47.2.1.3.2 Date <Dt> Presence: [1..1] Definition: Date associated with the referred document. Datatype: "ISODate" on page 1239

Payments Clearing and Settlement - Maintenance 2025 - 798 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

6.4.2.47.2.1.4 LineDetails <LineDtls> Presence: [0..*] Definition: Set of elements used to provide the content of the referred document line. LineDetails <LineDtls> contains the following DocumentLineInformation2 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Identification <Id> [1..*] 799 Type <Tp> [0..1] 800 CodeOrProprietary <CdOrPrtry> [1..1] 800 {Or Code <Cd> [1..1] CodeSet 800 Or} Proprietary <Prtry> [1..1] Text 800 Issuer <Issr> [0..1] Text 801 Number <Nb> [0..1] Text 801 RelatedDate <RltdDt> [0..1] Date 801 Description <Desc> [0..1] Text 801 Amount <Amt> [0..1] C39 801 RemittanceAmountAndType <RmtAmtAndTp> [0..*] 802 Type <Tp> [1..1] 802 {Or Code <Cd> [1..1] CodeSet 803 Or} Proprietary <Prtry> [1..1] Text 803 Amount <Amt> [1..1] Amount C2, C12 803 AdjustmentAmountAndReason [0..*] 803 <AdjstmntAmtAndRsn> Amount <Amt> [1..1] Amount C2, C12 803 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 804 Reason <Rsn> [0..1] Text 804 AdditionalInformation <AddtlInf> [0..1] Text 804

6.4.2.47.2.1.4.1 Identification <Id> Presence: [1..*] Definition: Provides identification of the document line.

Payments Clearing and Settlement - Maintenance 2025 - 799 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Identification <Id> contains the following DocumentLineIdentification1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Type <Tp> [0..1] 800 CodeOrProprietary <CdOrPrtry> [1..1] 800 {Or Code <Cd> [1..1] CodeSet 800 Or} Proprietary <Prtry> [1..1] Text 800 Issuer <Issr> [0..1] Text 801 Number <Nb> [0..1] Text 801 RelatedDate <RltdDt> [0..1] Date 801

6.4.2.47.2.1.4.1.1 Type <Tp> Presence: [0..1] Definition: Specifies the type of referred document line identification. Type <Tp> contains the following DocumentLineType1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. CodeOrProprietary <CdOrPrtry> [1..1] 800 {Or Code <Cd> [1..1] CodeSet 800 Or} Proprietary <Prtry> [1..1] Text 800 Issuer <Issr> [0..1] Text 801

6.4.2.47.2.1.4.1.1.1 CodeOrProprietary <CdOrPrtry> Presence: [1..1] Definition: Provides the type details of the referred document line identification. CodeOrProprietary <CdOrPrtry> contains one of the following DocumentLineType1Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 800 Or} Proprietary <Prtry> [1..1] Text 800

6.4.2.47.2.1.4.1.1.1.1 Code <Cd> Presence: [1..1] Definition: Line identification type in a coded form. Datatype: "ExternalDocumentLineType1Code" on page 1229 6.4.2.47.2.1.4.1.1.1.2 Proprietary <Prtry> Presence: [1..1]

Payments Clearing and Settlement - Maintenance 2025 - 800 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Proprietary identification of the type of the remittance document. Datatype: "Max35Text" on page 1246 6.4.2.47.2.1.4.1.1.2 Issuer <Issr> Presence: [0..1] Definition: Identification of the issuer of the reference document line identificationtype. Datatype: "Max35Text" on page 1246 6.4.2.47.2.1.4.1.2 Number <Nb> Presence: [0..1] Definition: Identification of the type specified for the referred document line. Datatype: "Max35Text" on page 1246 6.4.2.47.2.1.4.1.3 RelatedDate <RltdDt> Presence: [0..1] Definition: Date associated with the referred document line. Datatype: "ISODate" on page 1239 6.4.2.47.2.1.4.2 Description <Desc> Presence: [0..1] Definition: Description associated with the document line. Datatype: "Max2048Text" on page 1245 6.4.2.47.2.1.4.3 Amount <Amt> Presence: [0..1] Definition: Provides details on the amounts of the document line. Impacted by: C39 "RemittanceAmountAndTypeGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 801 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Amount <Amt> contains the following RemittanceAmount4 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. RemittanceAmountAndType <RmtAmtAndTp> [0..*] 802 Type <Tp> [1..1] 802 {Or Code <Cd> [1..1] CodeSet 803 Or} Proprietary <Prtry> [1..1] Text 803 Amount <Amt> [1..1] Amount C2, C12 803 AdjustmentAmountAndReason <AdjstmntAmtAndRsn> [0..*] 803 Amount <Amt> [1..1] Amount C2, C12 803 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 804 Reason <Rsn> [0..1] Text 804 AdditionalInformation <AddtlInf> [0..1] Text 804

Constraints

- RemittanceAmountAndTypeGuideline If Type/Code is equal to CREN, DUPA or REMI for RemittanceAmountAndType, RemittanceAmountAndType must not be repeated. 6.4.2.47.2.1.4.3.1 RemittanceAmountAndType <RmtAmtAndTp> Presence: [0..*] Definition: Type and amount of money for the referred document. RemittanceAmountAndType <RmtAmtAndTp> contains the following DocumentAmount1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Type <Tp> [1..1] 802 {Or Code <Cd> [1..1] CodeSet 803 Or} Proprietary <Prtry> [1..1] Text 803 Amount <Amt> [1..1] Amount C2, C12 803

6.4.2.47.2.1.4.3.1.1 Type <Tp> Presence: [1..1] Definition: Defines the type of amount. Type <Tp> contains one of the following DocumentAmountType1Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 803 Or} Proprietary <Prtry> [1..1] Text 803

Payments Clearing and Settlement - Maintenance 2025 - 802 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

6.4.2.47.2.1.4.3.1.1.1 Code <Cd> Presence: [1..1] Definition: Specifies the amount type, as published in an external referred amount code set. Datatype: "ExternalDocumentAmountType1Code" on page 1229 6.4.2.47.2.1.4.3.1.1.2 Proprietary <Prtry> Presence: [1..1] Definition: Specifies the amount type, in a free-text form. Datatype: "Max35Text" on page 1246 6.4.2.47.2.1.4.3.1.2 Amount <Amt> Presence: [1..1] Definition: Amount of money for the referred document. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.1.4.3.2 AdjustmentAmountAndReason <AdjstmntAmtAndRsn> Presence: [0..*] Definition: Specifies detailed information on the amount and reason of the adjustment. AdjustmentAmountAndReason <AdjstmntAmtAndRsn> contains the following DocumentAdjustment1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Amount <Amt> [1..1] Amount C2, C12 803 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 804 Reason <Rsn> [0..1] Text 804 AdditionalInformation <AddtlInf> [0..1] Text 804

6.4.2.47.2.1.4.3.2.1 Amount <Amt> Presence: [1..1] Definition: Amount of money of the document adjustment.

Payments Clearing and Settlement - Maintenance 2025 - 803 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.1.4.3.2.2 CreditDebitIndicator <CdtDbtInd> Presence: [0..1] Definition: Specifies whether the adjustment must be subtracted or added to the total amount. Datatype: "CreditDebitCode" on page 1227

CodeName Name Definition CRDT Credit Operation is an increase. DBIT Debit Operation is a decrease.

6.4.2.47.2.1.4.3.2.3 Reason <Rsn> Presence: [0..1] Definition: Specifies the reason for the adjustment. Datatype: "Max4Text" on page 1246 6.4.2.47.2.1.4.3.2.4 AdditionalInformation <AddtlInf> Presence: [0..1] Definition: Provides further details on the document adjustment. Datatype: "Max140Text" on page 1244 6.4.2.47.2.2 ReferredDocumentAmount <RfrdDocAmt> Presence: [0..1] Definition: Provides details on the amounts of the referred document. Impacted by: C39 "RemittanceAmountAndTypeGuideline"

Payments Clearing and Settlement - Maintenance 2025 - 804 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

ReferredDocumentAmount <RfrdDocAmt> contains the following RemittanceAmount4 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. RemittanceAmountAndType <RmtAmtAndTp> [0..*] 805 Type <Tp> [1..1] 805 {Or Code <Cd> [1..1] CodeSet 806 Or} Proprietary <Prtry> [1..1] Text 806 Amount <Amt> [1..1] Amount C2, C12 806 AdjustmentAmountAndReason <AdjstmntAmtAndRsn> [0..*] 806 Amount <Amt> [1..1] Amount C2, C12 806 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 807 Reason <Rsn> [0..1] Text 807 AdditionalInformation <AddtlInf> [0..1] Text 807

Constraints

- RemittanceAmountAndTypeGuideline If Type/Code is equal to CREN, DUPA or REMI for RemittanceAmountAndType, RemittanceAmountAndType must not be repeated. 6.4.2.47.2.2.1 RemittanceAmountAndType <RmtAmtAndTp> Presence: [0..*] Definition: Type and amount of money for the referred document. RemittanceAmountAndType <RmtAmtAndTp> contains the following DocumentAmount1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Type <Tp> [1..1] 805 {Or Code <Cd> [1..1] CodeSet 806 Or} Proprietary <Prtry> [1..1] Text 806 Amount <Amt> [1..1] Amount C2, C12 806

6.4.2.47.2.2.1.1 Type <Tp> Presence: [1..1] Definition: Defines the type of amount. Type <Tp> contains one of the following DocumentAmountType1Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 806 Or} Proprietary <Prtry> [1..1] Text 806

Payments Clearing and Settlement - Maintenance 2025 - 805 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

6.4.2.47.2.2.1.1.1 Code <Cd> Presence: [1..1] Definition: Specifies the amount type, as published in an external referred amount code set. Datatype: "ExternalDocumentAmountType1Code" on page 1229 6.4.2.47.2.2.1.1.2 Proprietary <Prtry> Presence: [1..1] Definition: Specifies the amount type, in a free-text form. Datatype: "Max35Text" on page 1246 6.4.2.47.2.2.1.2 Amount <Amt> Presence: [1..1] Definition: Amount of money for the referred document. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.2.2 AdjustmentAmountAndReason <AdjstmntAmtAndRsn> Presence: [0..*] Definition: Specifies detailed information on the amount and reason of the adjustment. AdjustmentAmountAndReason <AdjstmntAmtAndRsn> contains the following DocumentAdjustment1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Amount <Amt> [1..1] Amount C2, C12 806 CreditDebitIndicator <CdtDbtInd> [0..1] CodeSet 807 Reason <Rsn> [0..1] Text 807 AdditionalInformation <AddtlInf> [0..1] Text 807

6.4.2.47.2.2.2.1 Amount <Amt> Presence: [1..1] Definition: Amount of money of the document adjustment.

Payments Clearing and Settlement - Maintenance 2025 - 806 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.2.2.2 CreditDebitIndicator <CdtDbtInd> Presence: [0..1] Definition: Specifies whether the adjustment must be subtracted or added to the total amount. Datatype: "CreditDebitCode" on page 1227

CodeName Name Definition CRDT Credit Operation is an increase. DBIT Debit Operation is a decrease.

6.4.2.47.2.2.2.3 Reason <Rsn> Presence: [0..1] Definition: Specifies the reason for the adjustment. Datatype: "Max4Text" on page 1246 6.4.2.47.2.2.2.4 AdditionalInformation <AddtlInf> Presence: [0..1] Definition: Provides further details on the document adjustment. Datatype: "Max140Text" on page 1244 6.4.2.47.2.3 CreditorReferenceInformation <CdtrRefInf> Presence: [0..1] Definition: Reference information provided by the creditor to allow the identification of the underlying documents.

Payments Clearing and Settlement - Maintenance 2025 - 807 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

CreditorReferenceInformation <CdtrRefInf> contains the following CreditorReferenceInformation3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Type <Tp> [0..1] 808 CodeOrProprietary <CdOrPrtry> [1..1] 808 {Or Code <Cd> [1..1] CodeSet 808 Or} Proprietary <Prtry> [1..1] Text 808 Issuer <Issr> [0..1] Text 809 Reference <Ref> [0..1] Text 809

6.4.2.47.2.3.1 Type <Tp> Presence: [0..1] Definition: Specifies the type of creditor reference. Type <Tp> contains the following CreditorReferenceType3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. CodeOrProprietary <CdOrPrtry> [1..1] 808 {Or Code <Cd> [1..1] CodeSet 808 Or} Proprietary <Prtry> [1..1] Text 808 Issuer <Issr> [0..1] Text 809

6.4.2.47.2.3.1.1 CodeOrProprietary <CdOrPrtry> Presence: [1..1] Definition: Coded or proprietary format creditor reference type. CodeOrProprietary <CdOrPrtry> contains one of the following CreditorReferenceType2Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 808 Or} Proprietary <Prtry> [1..1] Text 808

6.4.2.47.2.3.1.1.1 Code <Cd> Presence: [1..1] Definition: Type of creditor reference, as published in an external creditor reference type code set. Datatype: "ExternalCreditorReferenceType1Code" on page 1229 6.4.2.47.2.3.1.1.2 Proprietary <Prtry> Presence: [1..1]

Payments Clearing and Settlement - Maintenance 2025 - 808 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Type of creditor reference, in a proprietary form. Datatype: "Max35Text" on page 1246 6.4.2.47.2.3.1.2 Issuer <Issr> Presence: [0..1] Definition: Entity that assigns the credit reference type. Datatype: "Max35Text" on page 1246 6.4.2.47.2.3.2 Reference <Ref> Presence: [0..1] Definition: Unique reference, as assigned by the creditor, to unambiguously refer to the payment transaction. Usage: If available, the initiating party should provide this reference in the structured remittance information, to enable reconciliation by the creditor upon receipt of the amount of money. If the business context requires the use of a creditor reference or a payment remit identification, and only one identifier can be passed through the end-to-end chain, the creditor's reference or payment remittance identification should be quoted in the end-to-end transaction identification. Datatype: "Max35Text" on page 1246 6.4.2.47.2.4 Invoicer <Invcr> Presence: [0..1] Definition: Identification of the organisation issuing the invoice, when it is different from the creditor or ultimate creditor.

Payments Clearing and Settlement - Maintenance 2025 - 809 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Invoicer <Invcr> contains the following elements (see "PartyIdentification272" on page 1193 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [0..1] Text 1194 PostalAddress <PstlAdr> [0..1] ± 1195 Identification <Id> [0..1] 1195 {Or OrganisationIdentification <OrgId> [1..1] 1196 AnyBIC <AnyBIC> [0..1] IdentifierSet C4 1197 LEI <LEI> [0..1] IdentifierSet 1197 Other <Othr> [0..*] 1197 Identification <Id> [1..1] Text 1198 SchemeName <SchmeNm> [0..1] 1198 {Or Code <Cd> [1..1] CodeSet 1198 Or} Proprietary <Prtry> [1..1] Text 1198 Issuer <Issr> [0..1] Text 1198 Or} PrivateIdentification <PrvtId> [1..1] 1198 DateAndPlaceOfBirth <DtAndPlcOfBirth> [0..1] 1199 BirthDate <BirthDt> [1..1] Date 1199 ProvinceOfBirth <PrvcOfBirth> [0..1] Text 1199 CityOfBirth <CityOfBirth> [1..1] Text 1200 CountryOfBirth <CtryOfBirth> [1..1] CodeSet C10 1200 Other <Othr> [0..*] 1200 Identification <Id> [1..1] Text 1200 SchemeName <SchmeNm> [0..1] 1200 {Or Code <Cd> [1..1] CodeSet 1201 Or} Proprietary <Prtry> [1..1] Text 1201 Issuer <Issr> [0..1] Text 1201 CountryOfResidence <CtryOfRes> [0..1] CodeSet C10 1201 ContactDetails <CtctDtls> [0..1] ± 1201

6.4.2.47.2.5 Invoicee <Invcee> Presence: [0..1] Definition: Identification of the party to whom an invoice is issued, when it is different from the debtor or ultimate debtor.

Payments Clearing and Settlement - Maintenance 2025 - 810 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Invoicee <Invcee> contains the following elements (see "PartyIdentification272" on page 1193 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [0..1] Text 1194 PostalAddress <PstlAdr> [0..1] ± 1195 Identification <Id> [0..1] 1195 {Or OrganisationIdentification <OrgId> [1..1] 1196 AnyBIC <AnyBIC> [0..1] IdentifierSet C4 1197 LEI <LEI> [0..1] IdentifierSet 1197 Other <Othr> [0..*] 1197 Identification <Id> [1..1] Text 1198 SchemeName <SchmeNm> [0..1] 1198 {Or Code <Cd> [1..1] CodeSet 1198 Or} Proprietary <Prtry> [1..1] Text 1198 Issuer <Issr> [0..1] Text 1198 Or} PrivateIdentification <PrvtId> [1..1] 1198 DateAndPlaceOfBirth <DtAndPlcOfBirth> [0..1] 1199 BirthDate <BirthDt> [1..1] Date 1199 ProvinceOfBirth <PrvcOfBirth> [0..1] Text 1199 CityOfBirth <CityOfBirth> [1..1] Text 1200 CountryOfBirth <CtryOfBirth> [1..1] CodeSet C10 1200 Other <Othr> [0..*] 1200 Identification <Id> [1..1] Text 1200 SchemeName <SchmeNm> [0..1] 1200 {Or Code <Cd> [1..1] CodeSet 1201 Or} Proprietary <Prtry> [1..1] Text 1201 Issuer <Issr> [0..1] Text 1201 CountryOfResidence <CtryOfRes> [0..1] CodeSet C10 1201 ContactDetails <CtctDtls> [0..1] ± 1201

6.4.2.47.2.6 TaxRemittance <TaxRmt> Presence: [0..1] Definition: Provides remittance information about a payment made for tax-related purposes.

Payments Clearing and Settlement - Maintenance 2025 - 811 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

TaxRemittance <TaxRmt> contains the following TaxData1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Creditor <Cdtr> [0..1] ± 813 Debtor <Dbtr> [0..1] ± 813 UltimateDebtor <UltmtDbtr> [0..1] ± 813 AdministrationZone <AdmstnZone> [0..1] Text 814 ReferenceNumber <RefNb> [0..1] Text 814 Method <Mtd> [0..1] Text 814 TotalTaxableBaseAmount <TtlTaxblBaseAmt> [0..1] Amount C2, C12 814 TotalTaxAmount <TtlTaxAmt> [0..1] Amount C2, C12 815 Date <Dt> [0..1] Date 815 SequenceNumber <SeqNb> [0..1] Quantity 815 Record <Rcrd> [0..*] 815 Type <Tp> [0..1] Text 816 Category <Ctgy> [0..1] Text 816 CategoryDetails <CtgyDtls> [0..1] Text 816 DebtorStatus <DbtrSts> [0..1] Text 817 CertificateIdentification <CertId> [0..1] Text 817 FormsCode <FrmsCd> [0..1] Text 817 Period <Prd> [0..1] 817 Year <Yr> [0..1] Year 817 Type <Tp> [0..1] CodeSet 817 FromToDate <FrToDt> [0..1] ± 818 TaxAmount <TaxAmt> [0..1] 819 Rate <Rate> [0..1] Rate 819 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 819 TotalAmount <TtlAmt> [0..1] Amount C2, C12 819 Details <Dtls> [0..*] 820 Period <Prd> [0..1] 820 Year <Yr> [0..1] Year 820 Type <Tp> [0..1] CodeSet 821 FromToDate <FrToDt> [0..1] ± 821 Amount <Amt> [1..1] Amount C2, C12 822

Payments Clearing and Settlement - Maintenance 2025 - 812 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 Or MessageElement<XML Tag> Mult. Type Constr. Page No.

AdditionalInformation <AddtlInf> [0..1] Text 822

6.4.2.47.2.6.1 Creditor <Cdtr> Presence: [0..1] Definition: Party on the credit side of the transaction to which the tax applies. Creditor <Cdtr> contains the following elements (see "TaxParty1" on page 1222 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. TaxIdentification <TaxId> [0..1] Text 1222 RegistrationIdentification <RegnId> [0..1] Text 1222 TaxType <TaxTp> [0..1] Text 1222

6.4.2.47.2.6.2 Debtor <Dbtr> Presence: [0..1] Definition: Party on the debit side of the transaction to which the tax applies. Debtor <Dbtr> contains the following elements (see "TaxParty2" on page 1221 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. TaxIdentification <TaxId> [0..1] Text 1221 RegistrationIdentification <RegnId> [0..1] Text 1221 TaxType <TaxTp> [0..1] Text 1221 Authorisation <Authstn> [0..1] 1221 Title <Titl> [0..1] Text 1222 Name <Nm> [0..1] Text 1222

6.4.2.47.2.6.3 UltimateDebtor <UltmtDbtr> Presence: [0..1] Definition: Ultimate party that owes an amount of money to the (ultimate) creditor, in this case, to the taxing authority.

Payments Clearing and Settlement - Maintenance 2025 - 813 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

UltimateDebtor <UltmtDbtr> contains the following elements (see "TaxParty2" on page 1221 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. TaxIdentification <TaxId> [0..1] Text 1221 RegistrationIdentification <RegnId> [0..1] Text 1221 TaxType <TaxTp> [0..1] Text 1221 Authorisation <Authstn> [0..1] 1221 Title <Titl> [0..1] Text 1222 Name <Nm> [0..1] Text 1222

6.4.2.47.2.6.4 AdministrationZone <AdmstnZone> Presence: [0..1] Definition: Territorial part of a country to which the tax payment is related. Datatype: "Max35Text" on page 1246 6.4.2.47.2.6.5 ReferenceNumber <RefNb> Presence: [0..1] Definition: Tax reference information that is specific to a taxing agency. Datatype: "Max140Text" on page 1244 6.4.2.47.2.6.6 Method <Mtd> Presence: [0..1] Definition: Method used to indicate the underlying business or how the tax is paid. Datatype: "Max35Text" on page 1246 6.4.2.47.2.6.7 TotalTaxableBaseAmount <TtlTaxblBaseAmt> Presence: [0..1] Definition: Total amount of money on which the tax is based. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217.

Payments Clearing and Settlement - Maintenance 2025 - 814 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Note: The decimal separator is a dot. 6.4.2.47.2.6.8 TotalTaxAmount <TtlTaxAmt> Presence: [0..1] Definition: Total amount of money as result of the calculation of the tax. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.6.9 Date <Dt> Presence: [0..1] Definition: Date by which tax is due. Datatype: "ISODate" on page 1239 6.4.2.47.2.6.10 SequenceNumber <SeqNb> Presence: [0..1] Definition: Sequential number of the tax report. Datatype: "Number" on page 1242 6.4.2.47.2.6.11 Record <Rcrd> Presence: [0..*] Definition: Record of tax details.

Payments Clearing and Settlement - Maintenance 2025 - 815 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Record <Rcrd> contains the following TaxRecord3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Type <Tp> [0..1] Text 816 Category <Ctgy> [0..1] Text 816 CategoryDetails <CtgyDtls> [0..1] Text 816 DebtorStatus <DbtrSts> [0..1] Text 817 CertificateIdentification <CertId> [0..1] Text 817 FormsCode <FrmsCd> [0..1] Text 817 Period <Prd> [0..1] 817 Year <Yr> [0..1] Year 817 Type <Tp> [0..1] CodeSet 817 FromToDate <FrToDt> [0..1] ± 818 TaxAmount <TaxAmt> [0..1] 819 Rate <Rate> [0..1] Rate 819 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 819 TotalAmount <TtlAmt> [0..1] Amount C2, C12 819 Details <Dtls> [0..*] 820 Period <Prd> [0..1] 820 Year <Yr> [0..1] Year 820 Type <Tp> [0..1] CodeSet 821 FromToDate <FrToDt> [0..1] ± 821 Amount <Amt> [1..1] Amount C2, C12 822 AdditionalInformation <AddtlInf> [0..1] Text 822

6.4.2.47.2.6.11.1 Type <Tp> Presence: [0..1] Definition: High level code to identify the type of tax details. Datatype: "Max35Text" on page 1246 6.4.2.47.2.6.11.2 Category <Ctgy> Presence: [0..1] Definition: Specifies the tax code as published by the tax authority. Datatype: "Max35Text" on page 1246 6.4.2.47.2.6.11.3 CategoryDetails <CtgyDtls> Presence: [0..1]

Payments Clearing and Settlement - Maintenance 2025 - 816 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Provides further details of the category tax code. Datatype: "Max35Text" on page 1246 6.4.2.47.2.6.11.4 DebtorStatus <DbtrSts> Presence: [0..1] Definition: Code provided by local authority to identify the status of the party that has drawn up the settlement document. Datatype: "Max35Text" on page 1246 6.4.2.47.2.6.11.5 CertificateIdentification <CertId> Presence: [0..1] Definition: Identification number of the tax report as assigned by the taxing authority. Datatype: "Max35Text" on page 1246 6.4.2.47.2.6.11.6 FormsCode <FrmsCd> Presence: [0..1] Definition: Identifies, in a coded form, on which template the tax report is to be provided. Datatype: "Max35Text" on page 1246 6.4.2.47.2.6.11.7 Period <Prd> Presence: [0..1] Definition: Set of elements used to provide details on the period of time related to the tax payment. Period <Prd> contains the following TaxPeriod3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Year <Yr> [0..1] Year 817 Type <Tp> [0..1] CodeSet 817 FromToDate <FrToDt> [0..1] ± 818

6.4.2.47.2.6.11.7.1 Year <Yr> Presence: [0..1] Definition: Year related to the tax payment. Datatype: "ISOYear" on page 1247 6.4.2.47.2.6.11.7.2 Type <Tp> Presence: [0..1] Definition: Identification of the period related to the tax payment. Datatype: "TaxRecordPeriod1Code" on page 1238

CodeName Name Definition MM01 FirstMonth Tax is related to the second month of the period.

Payments Clearing and Settlement - Maintenance 2025 - 817 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14 CodeName Name Definition MM02 SecondMonth Tax is related to the first month of the period.

MM03 ThirdMonth Tax is related to the third month of the period. MM04 FourthMonth Tax is related to the fourth month of the period. MM05 FifthMonth Tax is related to the fifth month of the period. MM06 SixthMonth Tax is related to the sixth month of the period. MM07 SeventhMonth Tax is related to the seventh month of the period. MM08 EighthMonth Tax is related to the eighth month of the period. MM09 NinthMonth Tax is related to the ninth month of the period. MM10 TenthMonth Tax is related to the tenth month of the period. MM11 EleventhMonth Tax is related to the eleventh month of the period. MM12 TwelfthMonth Tax is related to the twelfth month of the period. QTR1 FirstQuarter Tax is related to the first quarter of the period. QTR2 SecondQuarter Tax is related to the second quarter of the period. QTR3 ThirdQuarter Tax is related to the third quarter of the period. QTR4 FourthQuarter Tax is related to the forth quarter of the period. HLF1 FirstHalf Tax is related to the first half of the period. HLF2 SecondHalf Tax is related to the second half of the period.

6.4.2.47.2.6.11.7.3 FromToDate <FrToDt> Presence: [0..1] Definition: Range of time between a start date and an end date for which the tax report is provided. FromToDate <FrToDt> contains the following elements (see "DatePeriod2" on page 1168 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FromDate <FrDt> [1..1] Date 1168 ToDate <ToDt> [1..1] Date 1168

Payments Clearing and Settlement - Maintenance 2025 - 818 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

6.4.2.47.2.6.11.8 TaxAmount <TaxAmt> Presence: [0..1] Definition: Set of elements used to provide information on the amount of the tax record. TaxAmount <TaxAmt> contains the following TaxAmount3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Rate <Rate> [0..1] Rate 819 TaxableBaseAmount <TaxblBaseAmt> [0..1] Amount C2, C12 819 TotalAmount <TtlAmt> [0..1] Amount C2, C12 819 Details <Dtls> [0..*] 820 Period <Prd> [0..1] 820 Year <Yr> [0..1] Year 820 Type <Tp> [0..1] CodeSet 821 FromToDate <FrToDt> [0..1] ± 821 Amount <Amt> [1..1] Amount C2, C12 822

6.4.2.47.2.6.11.8.1 Rate <Rate> Presence: [0..1] Definition: Rate used to calculate the tax. Datatype: "PercentageRate" on page 1243 6.4.2.47.2.6.11.8.2 TaxableBaseAmount <TaxblBaseAmt> Presence: [0..1] Definition: Amount of money on which the tax is based. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.6.11.8.3 TotalAmount <TtlAmt> Presence: [0..1]

Payments Clearing and Settlement - Maintenance 2025 - 819 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Total amount that is the result of the calculation of the tax for the record. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.6.11.8.4 Details <Dtls> Presence: [0..*] Definition: Set of elements used to provide details on the tax period and amount. Details <Dtls> contains the following TaxRecordDetails3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Period <Prd> [0..1] 820 Year <Yr> [0..1] Year 820 Type <Tp> [0..1] CodeSet 821 FromToDate <FrToDt> [0..1] ± 821 Amount <Amt> [1..1] Amount C2, C12 822

6.4.2.47.2.6.11.8.4.1 Period <Prd> Presence: [0..1] Definition: Set of elements used to provide details on the period of time related to the tax payment. Period <Prd> contains the following TaxPeriod3 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Year <Yr> [0..1] Year 820 Type <Tp> [0..1] CodeSet 821 FromToDate <FrToDt> [0..1] ± 821

6.4.2.47.2.6.11.8.4.1.1 Year <Yr> Presence: [0..1] Definition: Year related to the tax payment.

Payments Clearing and Settlement - Maintenance 2025 - 820 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Datatype: "ISOYear" on page 1247 6.4.2.47.2.6.11.8.4.1.2 Type <Tp> Presence: [0..1] Definition: Identification of the period related to the tax payment. Datatype: "TaxRecordPeriod1Code" on page 1238

CodeName Name Definition MM01 FirstMonth Tax is related to the second month of the period. MM02 SecondMonth Tax is related to the first month of the period. MM03 ThirdMonth Tax is related to the third month of the period. MM04 FourthMonth Tax is related to the fourth month of the period. MM05 FifthMonth Tax is related to the fifth month of the period. MM06 SixthMonth Tax is related to the sixth month of the period. MM07 SeventhMonth Tax is related to the seventh month of the period. MM08 EighthMonth Tax is related to the eighth month of the period. MM09 NinthMonth Tax is related to the ninth month of the period. MM10 TenthMonth Tax is related to the tenth month of the period. MM11 EleventhMonth Tax is related to the eleventh month of the period. MM12 TwelfthMonth Tax is related to the twelfth month of the period. QTR1 FirstQuarter Tax is related to the first quarter of the period. QTR2 SecondQuarter Tax is related to the second quarter of the period. QTR3 ThirdQuarter Tax is related to the third quarter of the period. QTR4 FourthQuarter Tax is related to the forth quarter of the period. HLF1 FirstHalf Tax is related to the first half of the period. HLF2 SecondHalf Tax is related to the second half of the period.

6.4.2.47.2.6.11.8.4.1.3 FromToDate <FrToDt> Presence: [0..1]

Payments Clearing and Settlement - Maintenance 2025 - 821 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Definition: Range of time between a start date and an end date for which the tax report is provided. FromToDate <FrToDt> contains the following elements (see "DatePeriod2" on page 1168 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. FromDate <FrDt> [1..1] Date 1168 ToDate <ToDt> [1..1] Date 1168

6.4.2.47.2.6.11.8.4.2 Amount <Amt> Presence: [1..1] Definition: Underlying tax amount related to the specified period. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.6.11.9 AdditionalInformation <AddtlInf> Presence: [0..1] Definition: Further details of the tax record. Datatype: "Max140Text" on page 1244 6.4.2.47.2.7 GarnishmentRemittance <GrnshmtRmt> Presence: [0..1] Definition: Provides remittance information about a payment for garnishment-related purposes.

Payments Clearing and Settlement - Maintenance 2025 - 822 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

GarnishmentRemittance <GrnshmtRmt> contains the following Garnishment4 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Type <Tp> [1..1] 823 CodeOrProprietary <CdOrPrtry> [1..1] 823 {Or Code <Cd> [1..1] CodeSet 824 Or} Proprietary <Prtry> [1..1] Text 824 Issuer <Issr> [0..1] Text 824 Garnishee <Grnshee> [0..1] ± 824 GarnishmentAdministrator <GrnshmtAdmstr> [0..1] ± 825 ReferenceNumber <RefNb> [0..1] Text 826 Date <Dt> [0..1] Date 827 RemittedAmount <RmtdAmt> [0..1] Amount C2, C12 827 FamilyMedicalInsuranceIndicator [0..1] Indicator 827 <FmlyMdclInsrncInd> EmployeeTerminationIndicator <MplyeeTermntnInd> [0..1] Indicator 827

6.4.2.47.2.7.1 Type <Tp> Presence: [1..1] Definition: Specifies the type of garnishment. Type <Tp> contains the following GarnishmentType1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. CodeOrProprietary <CdOrPrtry> [1..1] 823 {Or Code <Cd> [1..1] CodeSet 824 Or} Proprietary <Prtry> [1..1] Text 824 Issuer <Issr> [0..1] Text 824

6.4.2.47.2.7.1.1 CodeOrProprietary <CdOrPrtry> Presence: [1..1] Definition: Provides the type details of the garnishment. CodeOrProprietary <CdOrPrtry> contains one of the following GarnishmentType1Choice elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. {Or Code <Cd> [1..1] CodeSet 824 Or} Proprietary <Prtry> [1..1] Text 824

Payments Clearing and Settlement - Maintenance 2025 - 823 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

6.4.2.47.2.7.1.1.1 Code <Cd> Presence: [1..1] Definition: Garnishment type in a coded form. Would suggest this to be an External Code List to contain: GNCS Garnishment from a third party payer for Child Support GNDP Garnishment from a Direct Payer for Child Support GTPP Garnishment from a third party payer to taxing agency. Datatype: "ExternalGarnishmentType1Code" on page 1230 6.4.2.47.2.7.1.1.2 Proprietary <Prtry> Presence: [1..1] Definition: Proprietary identification of the type of garnishment. Datatype: "Max35Text" on page 1246 6.4.2.47.2.7.1.2 Issuer <Issr> Presence: [0..1] Definition: Identification of the issuer of the garnishment type. Datatype: "Max35Text" on page 1246 6.4.2.47.2.7.2 Garnishee <Grnshee> Presence: [0..1] Definition: Ultimate party that owes an amount of money to the (ultimate) creditor, in this case, to the garnisher.

Payments Clearing and Settlement - Maintenance 2025 - 824 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

Garnishee <Grnshee> contains the following elements (see "PartyIdentification272" on page 1193 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [0..1] Text 1194 PostalAddress <PstlAdr> [0..1] ± 1195 Identification <Id> [0..1] 1195 {Or OrganisationIdentification <OrgId> [1..1] 1196 AnyBIC <AnyBIC> [0..1] IdentifierSet C4 1197 LEI <LEI> [0..1] IdentifierSet 1197 Other <Othr> [0..*] 1197 Identification <Id> [1..1] Text 1198 SchemeName <SchmeNm> [0..1] 1198 {Or Code <Cd> [1..1] CodeSet 1198 Or} Proprietary <Prtry> [1..1] Text 1198 Issuer <Issr> [0..1] Text 1198 Or} PrivateIdentification <PrvtId> [1..1] 1198 DateAndPlaceOfBirth <DtAndPlcOfBirth> [0..1] 1199 BirthDate <BirthDt> [1..1] Date 1199 ProvinceOfBirth <PrvcOfBirth> [0..1] Text 1199 CityOfBirth <CityOfBirth> [1..1] Text 1200 CountryOfBirth <CtryOfBirth> [1..1] CodeSet C10 1200 Other <Othr> [0..*] 1200 Identification <Id> [1..1] Text 1200 SchemeName <SchmeNm> [0..1] 1200 {Or Code <Cd> [1..1] CodeSet 1201 Or} Proprietary <Prtry> [1..1] Text 1201 Issuer <Issr> [0..1] Text 1201 CountryOfResidence <CtryOfRes> [0..1] CodeSet C10 1201 ContactDetails <CtctDtls> [0..1] ± 1201

6.4.2.47.2.7.3 GarnishmentAdministrator <GrnshmtAdmstr> Presence: [0..1] Definition: Party on the credit side of the transaction who administers the garnishment on behalf of the ultimate beneficiary.

Payments Clearing and Settlement - Maintenance 2025 - 825 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

GarnishmentAdministrator <GrnshmtAdmstr> contains the following elements (see "PartyIdentification272" on page 1193 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. Name <Nm> [0..1] Text 1194 PostalAddress <PstlAdr> [0..1] ± 1195 Identification <Id> [0..1] 1195 {Or OrganisationIdentification <OrgId> [1..1] 1196 AnyBIC <AnyBIC> [0..1] IdentifierSet C4 1197 LEI <LEI> [0..1] IdentifierSet 1197 Other <Othr> [0..*] 1197 Identification <Id> [1..1] Text 1198 SchemeName <SchmeNm> [0..1] 1198 {Or Code <Cd> [1..1] CodeSet 1198 Or} Proprietary <Prtry> [1..1] Text 1198 Issuer <Issr> [0..1] Text 1198 Or} PrivateIdentification <PrvtId> [1..1] 1198 DateAndPlaceOfBirth <DtAndPlcOfBirth> [0..1] 1199 BirthDate <BirthDt> [1..1] Date 1199 ProvinceOfBirth <PrvcOfBirth> [0..1] Text 1199 CityOfBirth <CityOfBirth> [1..1] Text 1200 CountryOfBirth <CtryOfBirth> [1..1] CodeSet C10 1200 Other <Othr> [0..*] 1200 Identification <Id> [1..1] Text 1200 SchemeName <SchmeNm> [0..1] 1200 {Or Code <Cd> [1..1] CodeSet 1201 Or} Proprietary <Prtry> [1..1] Text 1201 Issuer <Issr> [0..1] Text 1201 CountryOfResidence <CtryOfRes> [0..1] CodeSet C10 1201 ContactDetails <CtctDtls> [0..1] ± 1201

6.4.2.47.2.7.4 ReferenceNumber <RefNb> Presence: [0..1] Definition: Reference information that is specific to the agency receiving the garnishment. Datatype: "Max140Text" on page 1244

Payments Clearing and Settlement - Maintenance 2025 - 826 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

6.4.2.47.2.7.5 Date <Dt> Presence: [0..1] Definition: Date of payment which garnishment was taken from. Datatype: "ISODate" on page 1239 6.4.2.47.2.7.6 RemittedAmount <RmtdAmt> Presence: [0..1] Definition: Amount of money remitted for the referred document. Impacted by: C2 "ActiveOrHistoricCurrency", C12 "CurrencyAmount" Datatype: "ActiveOrHistoricCurrencyAndAmount" on page 1223

Constraints

- ActiveOrHistoricCurrency The Currency Code must be registered, or have already been registered. Valid active or historic currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and may be or not be withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.7.7 FamilyMedicalInsuranceIndicator <FmlyMdclInsrncInd> Presence: [0..1] Definition: Indicates if the person to whom the garnishment applies (that is, the ultimate debtor) has family medical insurance coverage available. Datatype: One of the following values must be used (see "TrueFalseIndicator" on page 1242):
- Meaning When True: True
- Meaning When False: False 6.4.2.47.2.7.8 EmployeeTerminationIndicator <MplyeeTermntnInd> Presence: [0..1] Definition: Indicates if the employment of the person to whom the garnishment applies (that is, the ultimate debtor) has been terminated. Datatype: One of the following values must be used (see "TrueFalseIndicator" on page 1242):
- Meaning When True: True
- Meaning When False: False 6.4.2.47.2.8 SecuritiesData <SctiesData> Presence: [0..*] Definition: Provides information on the securities trades that make up the payment.

Payments Clearing and Settlement - Maintenance 2025 - 827 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

SecuritiesData <SctiesData> contains the following SecuritiesAttributes1 elements

Or MessageElement<XML Tag> Mult. Type Constr. Page No. UniqueTransactionIdentifier <UnqTxIdr> [1..1] IdentifierSet 828 Amount <Amt> [0..1] Amount C1, C11 828

6.4.2.47.2.8.1 UniqueTransactionIdentifier <UnqTxIdr> Presence: [1..1] Definition: Unique transaction identifier will be created at the time a transaction is first executed, shared with all registered entities and counterparties involved in the transaction, and used to track that particular transaction during its lifetime. This identifier can also be known as the Unique Swap Identifier (USI). Datatype: "UTIIdentifier" on page 1241 6.4.2.47.2.8.2 Amount <Amt> Presence: [0..1] Definition: Amount of money for the trade. Impacted by: C1 "ActiveCurrency", C11 "CurrencyAmount" Datatype: "ActiveCurrencyAndAmount" on page 1222

Constraints

- ActiveCurrency The currency code must be a valid active currency code, not yet withdrawn on the day the message containing the currency is exchanged. Valid active currency codes are registered with the ISO 4217 Maintenance Agency, consist of three (3) contiguous letters, and are not yet withdrawn on the day the message containing the Currency is exchanged.
- CurrencyAmount The number of fractional digits (or minor unit of currency) must comply with ISO 4217. Note: The decimal separator is a dot. 6.4.2.47.2.9 AdditionalRemittanceInformation <AddtlRmtInf> Presence: [0..3] Definition: Additional information, in free text form, to complement the structured remittance information. Datatype: "Max140Text" on page 1244

#### 6.4.2.48 SupplementaryData <SplmtryData>

Presence: [0..*] Definition: Additional information that cannot be captured in the structured elements and/or any other specific block. Impacted by: C46 "SupplementaryDataRule"

Payments Clearing and Settlement - Maintenance 2025 - 828 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.008.001.14 FIToFICustomerCreditTransferV14

SupplementaryData <SplmtryData> contains the following elements (see "SupplementaryData1" on page 1190 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. PlaceAndName <PlcAndNm> [0..1] Text 1191 Envelope <Envlp> [1..1] (External Schema) 1191

Constraints

- SupplementaryDataRule This component may not be used without the explicit approval of a SEG and submission to the RA of ISO 20022 compliant structure(s) to be used in the Envelope element.

#### 6.4.3 SupplementaryData <SplmtryData>

Presence: [0..*] Definition: Additional information that cannot be captured in the structured elements and/or any other specific block. Impacted by: C46 "SupplementaryDataRule" SupplementaryData <SplmtryData> contains the following elements (see "SupplementaryData1" on page 1190 for details)

Or MessageElement<XML Tag> Mult. Type Constr. Page No. PlaceAndName <PlcAndNm> [0..1] Text 1191 Envelope <Envlp> [1..1] (External Schema) 1191

Constraints

- SupplementaryDataRule This component may not be used without the explicit approval of a SEG and submission to the RA of ISO 20022 compliant structure(s) to be used in the Envelope element.

Payments Clearing and Settlement - Maintenance 2025 - 829 March 2026 Approved by the Payments SEG on 12 January 2026 pacs.009.001.13 FinancialInstitutionCreditTransferV13

