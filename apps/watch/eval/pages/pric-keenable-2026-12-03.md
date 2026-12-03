Keenable Search API pricing starts with 100K free requests per month. After that, Pay as you go costs $4 per 1,000 requests, cloud only. Dedicated capacity for AI labs and inference platforms costs $1 per 1,000 requests at 100+ RPS, in the cloud or on-premises.

## Search API for your agents

Pay as you go

For AI Agent builders and AI Enthusiasts

$4 / 1,000 requests

$1 / 1,000 requests at 100+ RPS

## Our programs

Startups

Get $5,000 in Keenable credits, hands-on onboarding, and launch support to help your AI product scale from day one.

Academic

Get 100,000 Keenable credits every month for academic research and educational projects, with access across all Keenable products.

## Pricing FAQ

### How much does Keenable Search API cost?

$4 per 1,000 requests, pay as you go, once the 100K free requests of the month are used. AI labs and inference platforms running at 100+ requests per second (RPS) pay $1 per 1,000 requests on dedicated capacity, in the cloud or on-premises. Agents without an account can pay per call instead: $0.01 per search or fetch in USDC on Base over x402, with no key and no sign-up.

### What counts as a billable request?

One search or one fetch made with your API key or while signed in. Each operation is [metered as its own SKU](https://docs.keenable.ai/credits): `search.realtime`, `search.pro`, `fetch` (Keenable’s indexed copy of a page) and `fetch.live` (fetched from the source at request time). All four currently draw one credit per call. The exact cost of every call comes back in the response: in `usage` over HTTP and in `_meta["keenable/usage"]` over MCP. Calls without a key and pay-per-request calls never touch your credits.

### How many results does one request return?

Up to 10 by default. Set `max_results` anywhere from 1 to 50. A search is billed as one request whether it returns 1 result or 50. Each result carries the title, URL, a short description and a longer snippet where available, plus the publish date and the time Keenable indexed the page, where known.

### Does Keenable have a free tier, and when does it reset?

Every organization gets 100K requests per month at no cost. The allowance resets every month on the day your organization was created (on the last day of shorter months), and the console shows your remaining balance and the next reset date. Free requests are always spent first, before requests that you’ve bought.

### Do I need a credit card to start?

No. [Sign up](https://app.keenable.ai/signup), create an API key in the console, and the 100K monthly requests are available immediately. You can [try the API, the MCP server and the CLI](https://docs.keenable.ai/) before creating an account at all: without a key they run on a shared public pool of 1,000 requests per hour per IP address on each endpoint. A card is needed only to buy credits or turn on auto top-up.

### What happens when the free requests run out?

Calls to `/v1/search` and `/v1/fetch` return `402` until you buy credits in the console or the allowance resets. To avoid the stop, turn on auto top-up: when your purchased balance falls below a threshold you set ($5 by default), Keenable charges your saved card a set amount ($20 by default), up to a monthly cap ($1,000 by default). If your purchased balance is already below the threshold, the first top-up is charged as soon as you turn it on. Purchased credits never expire.

### Are there rate limits with and without an API key?

Yes. With an API key, the default limit is [10 RPS per organization](https://docs.keenable.ai/rate-limits), with no hourly cap. Without a key, calls draw on a public pool of 1,000 requests per hour and 10 RPS per IP address on each endpoint, shared with all other traffic from that address, so on shared hosting such as Replit or Vercel the headroom depends on who else is behind it. Agents paying per request over x402 get 50 paid requests per second per wallet. Keyless HTTP responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` for the hourly pool, and any `429` includes `Retry-After`. Top-ups of $1,000 or more within 90 days [raise your organization’s limit to 25 RPS for 90 days](https://docs.keenable.ai/rate-limits#raise-your-limit). If you need more than 25 RPS, [talk to the team](https://keenable.ai/contact): limits above that are set per organization.

### What is RPS, and why is $1 tied to 100+ RPS?

RPS is requests per second: how many calls your system sends at once. 100 RPS sustained is about 8.6 million requests a day, the volume of a lab or an inference platform running search inside its product. At that scale Keenable runs dedicated capacity for you, in our cloud or on your own infrastructure, and the price drops to $1 per 1,000 requests. The index and the ranking are the same as on pay as you go; see how they compare in the [NEEDLE search engine benchmarks](https://keenableai.github.io/needle/). The tier changes capacity, price and where it runs.

### Can I run Keenable on-premises?

Yes, on the plan for AI labs and inference platforms: $1 per 1,000 requests at 100+ RPS, deployed in the cloud or inside your own perimeter. Pay-as-you-go accounts are cloud only. To start, [contact us about an on-premises deployment](https://keenable.ai/contact).

### Is the MCP server billed separately?

No. The MCP server at `api.keenable.ai/mcp` runs the same search and fetch, at the same price, from the same credits as the HTTP API. With a key or a sign-in, every tool call reports its own cost in `_meta["keenable/usage"]`, including whether it came from the free allowance or from purchased credits. Without one, the MCP server answers on the shared public pool and nothing is billed. Integrations such as the Vercel AI SDK, Replit or Hermes work the same way: with your key or sign-in they bill your organization’s credits, without one they run on the free public pool.

### Is there a volume discount between $4 and $1?

Yes, on request. If your volume sits between pay as you go and 100 RPS, [ask the team for a quote](https://keenable.ai/contact): prices between $4 and $1 are set per organization. Bring your expected monthly requests and peak RPS to the conversation.

### Is there a program for startups?

Yes. The Keenable AI Startups program gives $5,000 in credits, valid for six months across every Keenable product: at today’s prices, about 1.25 million search requests. It also comes with a shared Slack channel with our team, a call with an engineer, and help promoting your launch. Startups backed by Accel and Conviction, AI teams building something cool, and friends of Keenable can [apply on the program page](https://keenable.ai/startups#apply).