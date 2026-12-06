export interface UpcomingAnnouncementConfig {
  slug: string;
  date: string;
  location: string;
  kicker: string;
  rsvpLink?: string;
}

// Keep null when no upcoming event announcement is active (e.g., after #Nov26MTP concluded).
export const ACTIVE_ANNOUNCEMENT: UpcomingAnnouncementConfig | null = null;
