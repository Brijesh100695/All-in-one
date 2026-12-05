import { BoardAssignment } from '@prisma/client';
import { prisma } from './prisma';

export const UP_BOARD_PORTAL_SLUG = 'up-board-class-10';
export const CBSE_BOARD_PORTAL_SLUG = 'cbse-class-10';

export type BoardPortalConfig = {
  assignment: BoardAssignment;
  slug: string;
  title: string;
  shortName: string;
  conductingBody: string;
  officialWebsite: string;
  sourceType: string;
};

export const BOARD_PORTALS: Record<BoardAssignment, BoardPortalConfig> = {
  UP_BOARD_CLASS_10: { assignment: 'UP_BOARD_CLASS_10', slug: UP_BOARD_PORTAL_SLUG, title: 'UP Board Class 10 — Board Exam 2027', shortName: 'UP Board Class 10', conductingBody: 'Uttar Pradesh Madhyamik Shiksha Parishad (UPMSP)', officialWebsite: 'https://upmsp.edu.in', sourceType: 'OFFICIAL_UPMSP' },
  CBSE_CLASS_10: { assignment: 'CBSE_CLASS_10', slug: CBSE_BOARD_PORTAL_SLUG, title: 'CBSE Board Class 10 — Written Practice', shortName: 'CBSE Board Class 10', conductingBody: 'Central Board of Secondary Education (CBSE)', officialWebsite: 'https://www.cbse.gov.in', sourceType: 'OFFICIAL_CBSE' },
};

/** Safe on reads: creates the two registry rows only when absent. */
export async function ensureBoardPortalRegistry(board?: BoardAssignment) {
  const category = await prisma.examCategory.upsert({
    where: { code: 'BOARD' },
    update: { name: 'Board Exams — Class 10', description: 'Written model papers, handwritten answer sheet submission, manual copy checking and performance reports.' },
    create: { name: 'Board Exams — Class 10', code: 'BOARD', description: 'Written model papers, handwritten answer sheet submission, manual copy checking and performance reports.', icon: 'GraduationCap', displayOrder: 8 },
  });
  const configs = board ? [BOARD_PORTALS[board]] : Object.values(BOARD_PORTALS);
  const portals = await Promise.all(configs.map((config) => prisma.exam.upsert({
    where: { slug: config.slug }, update: {},
    create: {
      slug: config.slug, title: config.title, shortName: config.shortName, conductingBody: config.conductingBody, officialWebsite: config.officialWebsite,
      description: `${config.shortName} written examination practice with handwritten answer-sheet upload and manual copy checking.`,
      eligibilitySummary: 'Class 10 written examination practice. This is not an official board result service.', categoryId: category.id,
      status: 'ACTIVE', isComingSoon: false, portalHeadline: 'Written model papers, handwritten answer-sheet submission, manual copy checking and performance reports.',
      latestNotification: 'Practice portal only. Results are not official board results.', notificationDate: 'Practice portal', officialNoticeUrl: config.officialWebsite,
      accentColor: '#2563EB', accessMode: 'FREE',
    },
  })));
  return board ? portals[0] : portals;
}

export async function ensureUpBoardPortalRegistry() { return ensureBoardPortalRegistry('UP_BOARD_CLASS_10'); }
export function isBoardPortalLive(portal: { status: string; isComingSoon: boolean; accessMode: string }) { return portal.status === 'ACTIVE' && !portal.isComingSoon && portal.accessMode !== 'DISABLED'; }
export const isUpBoardPortalLive = isBoardPortalLive;
