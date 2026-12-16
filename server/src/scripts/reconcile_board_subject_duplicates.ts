/**
 * Safely reconcile legacy same-name BoardSubject records.
 *
 * Default mode is read-only and prints the affected IDs. `--apply` moves
 * dependent board records in one transaction before deleting a duplicate.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");
const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-IN");

async function mergeSubject(canonicalId: string, duplicateId: string) {
  await prisma.$transaction(async (tx) => {
    const chapters = await tx.boardChapter.findMany({ where: { subjectId: duplicateId } });
    for (const chapter of chapters) {
      const target = await tx.boardChapter.findFirst({ where: { subjectId: canonicalId, session: chapter.session, title: { equals: chapter.title, mode: "insensitive" } } });
      if (target) {
        await tx.boardStudyNote.updateMany({ where: { chapterId: chapter.id }, data: { chapterId: target.id, chapter: target.title } });
        await tx.boardLesson.updateMany({ where: { chapterId: chapter.id }, data: { chapterId: target.id, chapter: target.title } });
        await tx.boardChapter.delete({ where: { id: chapter.id } });
      } else await tx.boardChapter.update({ where: { id: chapter.id }, data: { subjectId: canonicalId } });
    }
    await tx.boardLesson.updateMany({ where: { subjectId: duplicateId }, data: { subjectId: canonicalId } });
    await tx.boardStudyNote.updateMany({ where: { subjectId: duplicateId }, data: { subjectId: canonicalId } });
    await tx.boardExamPaper.updateMany({ where: { subjectId: duplicateId }, data: { subjectId: canonicalId } });
    await tx.boardSubject.delete({ where: { id: duplicateId } });
  });
}

async function main() {
  const subjects = await prisma.boardSubject.findMany({ orderBy: [{ board: "asc" }, { displayOrder: "asc" }, { createdAt: "asc" }] });
  const groups = new Map<string, typeof subjects>();
  for (const subject of subjects) { const key = `${subject.board}:${normalize(subject.name)}`; groups.set(key, [...(groups.get(key) || []), subject]); }
  const candidates = [...groups.values()].filter((group) => group.length > 1);
  if (!candidates.length) return console.log("No duplicate board subjects found.");
  for (const group of candidates) {
    const [canonical, ...duplicates] = group;
    console.log(`${canonical.board} '${canonical.name}': keep ${canonical.id} (${canonical.code}); merge ${duplicates.map((item) => `${item.id} (${item.code})`).join(", ")}`);
    if (apply) for (const duplicate of duplicates) await mergeSubject(canonical.id, duplicate.id);
  }
  console.log(apply ? "Reconciliation complete. Review the board catalogue." : "Dry run only. Re-run with --apply after reviewing this report.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
