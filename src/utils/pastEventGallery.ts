import { getExternalMediaLinks, type PastEventArchiveLinks } from './pastEventArchive';

const localPhotos = Object.keys(import.meta.glob(
  '/src/assets/images/events/*/photos/*.{[jJ][pP][gG],[jJ][pP][eE][gG],[pP][nN][gG],[gG][iI][fF],[wW][eE][bB][pP],[aA][vV][iI][fF]}'
));

export function getPastEventGalleryHref(
  slug: string | undefined,
  archiveLinks?: PastEventArchiveLinks
): string | undefined {
  if (!slug) return undefined;

  const hasLocalPhotos = localPhotos.some((path) => path.includes(`/events/${slug}/photos/`));
  return hasLocalPhotos || getExternalMediaLinks(archiveLinks).length > 0
    ? `/past-events/${slug}/gallery/`
    : undefined;
}
