import { prisma } from '../prisma';

const subjects = [
  ['HINDI', 'Hindi', 'हिन्दी'], ['ENGLISH', 'English', 'अंग्रेज़ी'], ['MATHEMATICS', 'Mathematics', 'गणित'],
  ['SCIENCE', 'Science', 'विज्ञान'], ['SOCIAL_SCIENCE', 'Social Science', 'सामाजिक विज्ञान'], ['SANSKRIT', 'Sanskrit', 'संस्कृत'],
] as const;

async function main() {
  for (const [code, name, nameHindi] of subjects) {
    await prisma.boardSubject.upsert({ where: { code }, create: { code, name, nameHindi, displayOrder: subjects.findIndex((s) => s[0] === code) + 1 }, update: { name, nameHindi } });
  }
  console.log(`UP Board Class 10: ${subjects.length} core subjects seeded.`);
}
main().finally(() => prisma.$disconnect());
