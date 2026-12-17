import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";
import { isValidPastEventAnchor } from "./utils/pastEventAnchor.js";

const posts = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/posts" }),
  schema: ({ image }) => z.object({
    title: z.string(),
    date: z.coerce.date().optional(),
    description: z.string(),    
    cover: image().optional(),
    author: z.string(),
    slug: z.string().optional(),
    layout: z.string().optional(),
    heroImage: z.string().optional(),
    ogImage: z.string().optional(),
    tags: z.array(z.string()).optional(),
    categories: z.array(z.string()).optional(),
    draft: z.boolean().optional().default(false),
    featured: z.boolean().optional().default(false),
    highlightUntil: z.coerce.date().optional(),
  }),
});

const pastEvents = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "./src/content/pastEvents" }),
  schema: ({ image }) => z.object({
    title: z.string().describe("Event title"),
    date: z.coerce.date().describe("Event date"),
    location: z.string().describe("Event location"),
    description: z.string().describe("Event description"),
    eventType: z.enum(["meetup", "workshop", "conference", "discussion", "hackathon", "other"]).optional().describe("Type of event"),
    coverImage: image().optional().describe("Event cover image"),
    anchor: z.string()
      .refine(isValidPastEventAnchor, { message: "Use lowercase letters, digits, and single hyphens" })
      .optional()
      .describe("Permanent Past Events fragment override for collisions; do not change once published"),
    highlights: z.array(z.object({
      label: z.string().describe("Highlight label, e.g. Registrations"),
      value: z.string().describe("Highlight value, e.g. 500+"),
    })).optional().describe("Optional event statistics shown on the detail page"),
    recapPostSlug: z.string().optional().describe("Blog post slug for the full event recap"),
    recapExcerpt: z.string().optional().describe("Short recap teaser shown on the event detail page"),
    speakerResources: z.array(z.object({
      speakerName: z.string().describe("Speaker's name"),
      speakerGithub: z.string().optional().describe("Speaker's GitHub handle"),
      coSpeakers: z.array(z.string()).optional().describe("Co-presenters' GitHub handles for this session"),
      sessionTitle: z.string().optional().describe("Session/talk title used to group resources"),
      resourceTitle: z.string().describe("Resource title"),
      resourceUrl: z.string()
        .refine(
          (url) => /^(https?:\/\/|\.\/resources\/|\/[a-z0-9-._~:/?#[\]@!$&'()*+,;=]+)/.test(url),
          { message: "Must be http(s)://, ./resources/, or absolute path starting with /" }
        )
        .describe("URL to the resource (http(s)://, ./resources/file, or /absolute/path)"),
      resourceType: z.enum(["slides", "video", "recording", "documentation", "blog", "github", "other"]).describe("Type of resource"),
      description: z.string().optional().describe("Brief description of the resource"),
    })).optional().describe("Array of speaker resources for this event"),
    archiveLinks: z.object({
      archiveUrl: z.string().url().optional().describe("Canonical event archive URL"),
      mediaUrl: z.string().url().optional().describe("Canonical media archive URL"),
      photosUrl: z.string().url().optional().describe("Canonical photos archive URL"),
      videosUrl: z.string().url().optional().describe("Canonical videos archive URL"),
      recapUrl: z.string().url().optional().describe("Canonical recap URL"),
      speakersUrl: z.string().url().optional().describe("Canonical speakers archive URL"),
      resourcesUrl: z.string().url().optional().describe("Canonical resources archive URL"),
      communityUrl: z.string().url().optional().describe("Canonical community contributions URL"),
    }).optional().describe("Links to the canonical public event archive"),
  }),
});

export const collections = { posts, pastEvents };