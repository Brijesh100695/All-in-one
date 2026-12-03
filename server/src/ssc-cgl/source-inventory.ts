export type SscCglSourceAvailability =
  | 'SOURCE_UNAVAILABLE'
  | 'OFFICIAL_NOTICE_LOGIN_RESTRICTED'
  | 'INCOMPLETE_SOURCE'
  | 'READY_FOR_LICENSED_IMPORT';

export type SscCglSourceInventoryItem = {
  year: number;
  status: SscCglSourceAvailability;
  sourceUrl?: string;
  sourceNote: string;
  expectedQuestionCount?: number;
  officialAnswerKeyAvailable: boolean;
  importStatus: 'NOT_IMPORTED' | 'DRAFT' | 'PUBLISHED';
};

const officialAnswerKeyIndex = 'https://ssc.gov.in/home/answer-key';

/**
 * This is an availability ledger, not a claim that a paper is licensed for
 * republication. SSC notices often confirm that a candidate-specific question
 * paper and answer key were available for a time-limited authenticated login.
 * Those notices alone are not a reusable source package, so every entry stays
 * unavailable until an administrator records a complete permitted source.
 */
const officialNoticeOverrides: Record<number, Pick<SscCglSourceInventoryItem, 'status' | 'sourceUrl' | 'sourceNote' | 'officialAnswerKeyAvailable'>> = {
  2017: {
    status: 'OFFICIAL_NOTICE_LOGIN_RESTRICTED',
    sourceUrl: 'https://ssc.nic.in/SSCFileServer/sscold2websitepdf/english/notice_pdf/cglanswerkey07092017.pdf',
    sourceNote: 'Official notice confirms a Tier-I answer-key release; no reusable complete paper package is stored in this project.',
    officialAnswerKeyAvailable: true,
  },
  2020: {
    status: 'OFFICIAL_NOTICE_LOGIN_RESTRICTED',
    sourceUrl: 'https://ssc.nic.in/SSCFileServer/PortalManagement/UploadedFiles/Final_answer_key_CGL_write_up_Tier-1_2020_09122021.pdf',
    sourceNote: 'Official notice describes candidate-login access to final keys and question papers for a limited period; it is not a republication licence.',
    officialAnswerKeyAvailable: true,
  },
  2021: {
    status: 'OFFICIAL_NOTICE_LOGIN_RESTRICTED',
    sourceUrl: 'https://doc.ssc.nic.in/SecAudit/Portal/AnswerKey',
    sourceNote: 'Official answer-key archive lists the Tier-I final-key notice; no complete licensed source package is stored here.',
    officialAnswerKeyAvailable: true,
  },
  2022: {
    status: 'OFFICIAL_NOTICE_LOGIN_RESTRICTED',
    sourceUrl: 'https://ssc.nic.in/Portal/Notices',
    sourceNote: 'Official notice archive lists the 2022 final-key notice; complete reusable paper content is not bundled in this project.',
    officialAnswerKeyAvailable: true,
  },
  2023: {
    status: 'OFFICIAL_NOTICE_LOGIN_RESTRICTED',
    sourceUrl: 'https://ssc.nic.in/SSCFileServer/PortalManagement/UploadedFiles/Write_up_Answer%20Keys_CGLE_2023_T1_-29092023.pdf',
    sourceNote: 'Official final-key notice is recorded, but the candidate paper was delivered through restricted access and is not imported.',
    officialAnswerKeyAvailable: true,
  },
  2024: {
    status: 'OFFICIAL_NOTICE_LOGIN_RESTRICTED',
    sourceUrl: 'https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/Writeup_Final_Anwerkey_CGLE_2024_T1_191224.pdf',
    sourceNote: 'Official final-key notice is available; this repository has no complete paper package with reuse permission.',
    officialAnswerKeyAvailable: true,
  },
};

export const SSC_CGL_SOURCE_INVENTORY: SscCglSourceInventoryItem[] = Array.from({ length: 26 }, (_, index) => {
  const year = 2000 + index;
  const override = officialNoticeOverrides[year];
  return {
    year,
    status: override?.status || 'SOURCE_UNAVAILABLE',
    sourceUrl: override?.sourceUrl || officialAnswerKeyIndex,
    sourceNote: override?.sourceNote || 'Verified original papers are currently unavailable for this examination year.',
    expectedQuestionCount: undefined,
    officialAnswerKeyAvailable: override?.officialAnswerKeyAvailable || false,
    importStatus: 'NOT_IMPORTED',
  };
});
