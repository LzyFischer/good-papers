import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// Author, institution, area and search pages list thousands of OpenAlex papers;
// a crawler following them would trigger an AI-panel judgment for each one.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: ["/author/", "/org/", "/area/", "/ask", "/search", "/api/", "/admin/", "/*?org=", "/*?author=", "/paper/*/opengraph-image"] },
      // Bulk AI-training and SEO crawlers: most of the traffic, none of the readers. Also
      // denied in the Vercel firewall ("Block bulk crawlers"), since not all of them listen.
      { userAgent: ["meta-externalagent", "Amazonbot", "SERankingBacklinksBot"], disallow: "/" },
      // Share cards are drawn on demand and cost the most CPU; search crawlers don't need them,
      // link previews do. (A crawler follows only its own group, so these keep the whole site.)
      { userAgent: ["Twitterbot", "facebookexternalhit", "LinkedInBot", "Slackbot", "Slackbot-LinkExpanding", "Discordbot", "WhatsApp", "TelegramBot", "redditbot"], allow: "/" },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
