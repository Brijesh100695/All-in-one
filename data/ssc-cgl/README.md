# SSC CGL verified-paper intake

This folder deliberately contains no recreated or scraped SSC CGL question papers.

SSC notices confirm release of final answer keys and candidate-specific question papers, but the paper downloads are normally available through a candidate login for a limited window. The repository has no source PDF, response sheet, answer key, or licence record that can substantiate a complete paper.

Use the isolated SSC CGL importer only after collecting a legally reusable source package. A paper must supply:

- unique `sourcePaperKey` (for example `SSC-CGL-2024-T1-YYYY-MM-DD-S1`);
- year, date only when verified, shift only when verified, tier and paper type;
- source URL/reference, verified official final answer key, and an explicit reuse licence or written permission record;
- a complete question set matching its specific pattern;
- complete options, answer key, detailed solution, and diagrams where required.

Unverified or incomplete imports must remain drafts. The publish validator is available at `GET /api/ssc-cgl/admin/papers/:testId/validate` for administrators. The importer is dry-run by default: `tsx src/scripts/import_ssc_cgl.ts --manifest <file.json>`. Add `--apply` only after the source package has been reviewed. Existing `sourcePaperKey` records are skipped, never overwritten.

The student-facing availability ledger covers 2000–2025. A notice that a candidate could download a paper is recorded as `OFFICIAL_NOTICE_LOGIN_RESTRICTED`; it is not evidence of permission to reproduce the paper here.

Official discovery references:

- https://ssc.gov.in/home/answer-key
- https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/Writeup_Final_Anwerkey_CGLE_2024_T1_191224.pdf
- https://ssc.nic.in/SSCFileServer/PortalManagement/UploadedFiles/Write_up_Answer%20Keys_CGLE_2023_T1_-29092023.pdf
- https://www.ssc.nic.in/SSCFileServer/PortalManagement/UploadedFiles/FinalAnswerkey_CGLE2022_tier1_27022023.pdf
