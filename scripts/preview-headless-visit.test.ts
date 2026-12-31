import assert from "node:assert/strict";
import fs from "node:fs";
import { isLikelyAutomatedVisit, isPreviewHeadlessLandingVisit, isTrackedLandingVisit } from "../utils/tracking/visitMetrics";

const saved = { VERCEL: process.env.VERCEL, VERCEL_ENV: process.env.VERCEL_ENV, NODE_ENV: process.env.NODE_ENV };
const env = process.env as Record<string, string | undefined>;
function set(name: string, value: string | undefined) {
  if (value === undefined) delete env[name]; else env[name] = value;
}
const headless = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36";
try {
  const cases: { vercel?: string; environment?: string; node: string; allowed: boolean }[] = [
    { vercel: "1", environment: "preview", node: "production", allowed: true },
    { vercel: "1", environment: "production", node: "production", allowed: false },
    { vercel: "1", environment: "development", node: "development", allowed: false },
    { vercel: "1", environment: undefined, node: "production", allowed: false },
    { vercel: undefined, environment: undefined, node: "production", allowed: false },
    { vercel: undefined, environment: undefined, node: "development", allowed: false },
    { vercel: "1", environment: "", node: "production", allowed: false },
    { vercel: "1", environment: "Preview", node: "production", allowed: false },
  ];
  for (const c of cases) {
    set("VERCEL", c.vercel); set("VERCEL_ENV", c.environment); set("NODE_ENV", c.node);
    assert.equal(isPreviewHeadlessLandingVisit(headless), c.allowed, JSON.stringify(c));
  }
  set("VERCEL", "1"); set("VERCEL_ENV", "preview");
  assert.equal(isPreviewHeadlessLandingVisit("facebookexternalhit/1.1"), false);
  assert.equal(isPreviewHeadlessLandingVisit(headless + " Googlebot"), false);
  assert.equal(isPreviewHeadlessLandingVisit("Mozilla/5.0 Chrome/158.0.0.0 Safari/537.36"), false);
  assert.equal(isLikelyAutomatedVisit(headless), true);
  assert.equal(isTrackedLandingVisit({ event_type: "page_view", user_agent: headless }), false);
  const route = fs.readFileSync("app/go/[ref]/route.ts", "utf8");
  assert.match(route, /isPreviewHeadlessLandingVisit\(userAgent\) &&\s*request.headers.get\("purpose"\) !== "prefetch" &&\s*!request.headers.get\("sec-purpose"\)\?\.includes\("prefetch"\)/);
  console.log("preview headless visit guard tests passed");
} finally {
  for (const [name, value] of Object.entries(saved)) set(name, value);
}
