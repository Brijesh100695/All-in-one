import { prisma } from './prisma';

/**
 * The written-exam module has its own tables, but it still needs one stable
 * Exam record for the shared portal directory and admin configuration UI.
 * Upsert makes this safe for existing deployments and prevents duplicates.
 */
export const UP_BOARD_PORTAL_SLUG = 'up-board-class-10';

export async function ensureUpBoardPortalRegistry() {
  const category = await prisma.examCategory.upsert({
    where: { code: 'BOARD' },
    update: {},
    create: {
      name: 'School Board Written Practice',
      code: 'BOARD',
      description: 'Written examination practice with handwritten answer-sheet evaluation.',
      icon: 'GraduationCap',
      displayOrder: 8,
    },
  });

  return prisma.exam.upsert({
    where: { slug: UP_BOARD_PORTAL_SLUG },
    update: {},
    create: {
      slug: UP_BOARD_PORTAL_SLUG,
      title: 'UP Board Class 10 — Board Exam 2027',
      shortName: 'UP Board Class 10',
      conductingBody: 'Uttar Pradesh Madhyamik Shiksha Parishad (UPMSP)',
      officialWebsite: 'https://upmsp.edu.in',
      description: 'UP Board Class 10 written examination practice with handwritten answer-sheet upload and manual copy checking.',
      eligibilitySummary: 'Class 10 written examination practice. This is not an official UPMSP result service.',
      categoryId: category.id,
      status: 'ACTIVE',
      isComingSoon: false,
      portalHeadline: 'Written model papers, handwritten answer-sheet submission, and manual copy checking.',
      latestNotification: 'Practice portal only. Results are not official UPMSP results.',
      notificationDate: 'Practice portal',
      officialNoticeUrl: 'https://upmsp.edu.in',
      accentColor: '#2563EB',
      accessMode: 'FREE',
    },
  });
}

export function isUpBoardPortalLive(portal: { status: string; isComingSoon: boolean; accessMode: string }) {
  return portal.status === 'ACTIVE' && !portal.isComingSoon && portal.accessMode !== 'DISABLED';
}
