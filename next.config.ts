import type { NextConfig } from "next";

// Who gets a paper's own share card: apps that show link previews, and readers saving the image
// (?card=1, components/ShareButton.tsx). Anyone else (crawlers, mostly) gets one static picture
// from the CDN: drawing a card per crawled paper was two thirds of the site's CPU time.
const PREVIEWS =
  ".*(Twitterbot|facebookexternalhit|Facebot|LinkedInBot|Slack|Discordbot|WhatsApp|TelegramBot|redditbot|Bluesky|Mastodon|MicroMessenger|Lark|Feishu|SkypeUriPreview|Iframely|Embedly).*";

const nextConfig: NextConfig = {
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/paper/:id/opengraph-image",
          missing: [
            { type: "header", key: "user-agent", value: PREVIEWS },
            { type: "query", key: "card" },
          ],
          destination: "/share-card.png",
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
