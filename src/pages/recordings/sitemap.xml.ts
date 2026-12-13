import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { FEATURED_SESSION_PREMIERE } from '../../data/featuredSessionPremiere';
import { loadRecordingsOnce } from '../../utils/recordingData';
import { renderRecordingSitemap } from '../../utils/recordingRoutes';

export const prerender = true;

/** Static sitemap built from the same route data as /recordings/<event>/<key>/. */
export const GET: APIRoute = async () => {
  const events = await getCollection('pastEvents');
  const { routes } = await loadRecordingsOnce(
    events.map((event) => ({
      slug: event.id.replace(/\/index$/, ''),
      speakersUrl: event.data.archiveLinks?.speakersUrl,
    })),
    FEATURED_SESSION_PREMIERE
  );

  return new Response(renderRecordingSitemap(routes), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
