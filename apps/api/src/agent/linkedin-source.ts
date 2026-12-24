/**
 * Reading postings from LinkedIn.
 *
 * Uses the job search that LinkedIn serves to logged-out browsers
 * (`/jobs-guest/jobs/api/...`), which needs no account, session or API key.
 * The cards hold only a title, company and place, so each new card is opened
 * once to read the advert itself: a score from three lines of text is noise.
 *
 * LinkedIn rate-limits these pages and can change the markup, so every failure
 * becomes a warning. A blocked page must never fail the whole scan.
 */

import {
  type ChannelFetch,
  type ChannelPost,
  decodeEntities,
  htmlToText,
} from "./telegram-source.js"

/** The `channel` value stored for every posting that came from LinkedIn. */
export const LINKEDIN_SOURCE = "linkedin"

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

/** One search page holds ten cards. */
const PAGE_SIZE = 10

/**
 * One page of cards per scan. LinkedIn answers HTTP 429 quickly once a scan
 * asks for much more than this, and a refused page finds nothing at all.
 */
export const LINKEDIN_MAX_PAGES = 1

/** Adverts read per scan, for the same reason. */
export const LINKEDIN_MAX_DETAILS = 4

/**
 * A posting older than this is not worth an application: the search asks
 * LinkedIn for the last 30 days, and the cards are checked against the same
 * limit in case the site ignores the filter.
 */
export const LINKEDIN_MAX_AGE_DAYS = 30

/** A pause between adverts, so six reads do not look like a burst. */
const DETAIL_DELAY_MS = 1_200

const TIMEOUT_MS = 20_000

function plainText(html: string | undefined) {
  if (!html) return ""
  return htmlToText(
    html.replace(/<\/(?:p|li|div|h\d)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim()
}

function firstMatch(html: string, pattern: RegExp) {
  return pattern.exec(html)?.[1] ?? ""
}

/**
 * Turns one search page into postings. The markup is LinkedIn's public card
 * list: `data-entity-urn` names the job id, and the card holds the title, the
 * company, the place and the date.
 */
export function parseLinkedInPage(html: string): ChannelPost[] {
  const posts: ChannelPost[] = []
  const blocks = html.split(/data-entity-urn="urn:li:jobPosting:/).slice(1)

  for (const block of blocks) {
    const id = firstMatch(block, /^([0-9]+)"/)
    const title = plainText(
      firstMatch(block, /base-search-card__title[^>]*>([\s\S]*?)<\/h3>/)
    )
    const company = plainText(
      firstMatch(
        block,
        /base-search-card__subtitle[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/
      ) || firstMatch(block, /base-search-card__subtitle[^>]*>([\s\S]*?)<\/h4>/)
    )
    const location = plainText(
      firstMatch(block, /job-search-card__location[^>]*>([\s\S]*?)<\/span>/)
    )
    const link = decodeEntities(
      firstMatch(block, /base-card__full-link[^>]*href="([^"]+)"/)
    ).split("?")[0]
    const postedRaw = firstMatch(block, /<time[^>]*datetime="([^"]+)"/)
    const postedAt = postedRaw ? new Date(postedRaw) : null

    if (!id || !title || !link) continue

    posts.push({
      key: `${LINKEDIN_SOURCE}:${id}`,
      channel: LINKEDIN_SOURCE,
      messageId: null,
      postedAt: postedAt && !Number.isNaN(postedAt.getTime()) ? postedAt : null,
      // The text the matcher reads: the card alone, before the advert is read.
      text: [title, company, location].filter(Boolean).join("\n"),
      url: link,
      title,
      company,
      location,
    })
  }

  return posts
}

/** The advert behind one card, as plain text. Empty when LinkedIn refuses. */
export function parseLinkedInDetail(html: string) {
  const body = firstMatch(
    html,
    /show-more-less-html__markup[^>]*>([\s\S]*?)<\/div>/
  )
  return plainText(body)
}

/** LinkedIn says this on an advert that takes no more applications. */
const CLOSED_RE = /no longer accepting applications/i

export function linkedInAdvertClosed(html: string) {
  return CLOSED_RE.test(html)
}

async function get(url: string) {
  return await fetch(url, {
    headers: {
      "user-agent": USER_AGENT,
      accept: "text/html,application/xhtml+xml",
      "accept-language": "en-US,en;q=0.9",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
}

/** The job id of a stored key, so the advert can be opened again. */
export function linkedInJobId(key: string) {
  return key.startsWith(`${LINKEDIN_SOURCE}:`)
    ? key.slice(LINKEDIN_SOURCE.length + 1)
    : ""
}

export type LinkedInDetail = { text: string; closed: boolean }

export async function fetchLinkedInDetail(
  key: string
): Promise<LinkedInDetail> {
  const id = linkedInJobId(key)
  if (!id) return { text: "", closed: false }
  await new Promise((resolve) => setTimeout(resolve, DETAIL_DELAY_MS))
  try {
    const response = await get(
      `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${encodeURIComponent(id)}`
    )
    if (!response.ok) return { text: "", closed: false }
    const html = await response.text()
    return {
      text: parseLinkedInDetail(html),
      closed: linkedInAdvertClosed(html),
    }
  } catch {
    // The card text still describes the posting, so a refused advert is not a
    // reason to drop it.
    return { text: "", closed: false }
  }
}

/**
 * The newest cards for one search, up to `limit`. A page that LinkedIn refuses
 * ends the walk with a warning instead of an empty result with no reason.
 */
export async function fetchLinkedInJobs(
  keywords: string,
  location: string,
  limit: number
): Promise<ChannelFetch> {
  const search = keywords.trim()
  if (!search) return { posts: [], warnings: [] }

  const posts: ChannelPost[] = []
  const warnings: string[] = []
  const wanted = Math.min(limit, LINKEDIN_MAX_PAGES * PAGE_SIZE)
  const oldest = Date.now() - LINKEDIN_MAX_AGE_DAYS * 24 * 60 * 60 * 1000

  for (
    let page = 0;
    posts.length < wanted && page < LINKEDIN_MAX_PAGES;
    page++
  ) {
    const params = new URLSearchParams({
      keywords: search,
      location: location.trim(),
      // LinkedIn's own "past month" filter, in seconds.
      f_TPR: `r${LINKEDIN_MAX_AGE_DAYS * 24 * 60 * 60}`,
      start: String(page * PAGE_SIZE),
    })

    try {
      const response = await get(
        `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params}`
      )
      if (!response.ok) {
        warnings.push(
          response.status === 429 || response.status === 999
            ? `LinkedIn rate-limited the scan (HTTP ${response.status}). It will try again on the next scan.`
            : `LinkedIn returned HTTP ${response.status} for "${search}".`
        )
        break
      }

      const found = parseLinkedInPage(await response.text()).filter(
        (post) => post.postedAt === null || post.postedAt.getTime() >= oldest
      )
      if (found.length === 0) break
      posts.push(...found)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      warnings.push(`LinkedIn search "${search}" failed: ${reason}`)
      break
    }
  }

  const unique = new Map(posts.map((post) => [post.key, post]))
  return { posts: [...unique.values()].slice(0, wanted), warnings }
}
