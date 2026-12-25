Live /mcp URL: https://learn-mcp-step-20.osqazi.workers.dev/mcp

# Step 20 notes: Billing and distribution

I added plan gating to every tool call, a per-company monthly usage counter, a `get_my_plan` tool with a plan-usage widget, URL-mode elicitation upgrades through Stripe Checkout, and a Stripe webhook that applies plan changes. I also added a ChatGPT listing mode behind `LISTING_MODE=chatgpt` that hides prices, upgrades and checkout links.

Reflection:
- What I learned: I turned billing into a server-side control plane. Every tool call now checks the company plan and counts usage atomically, upgrades run through a sealed URL-mode elicitation to Stripe Checkout, and plan changes apply only after a verified webhook. I also added a ChatGPT-safe listing mode that removes prices, upgrades and checkout links.
- What was hard, and how I got past it: the upgrade link failed because the restricted Stripe key lacked Checkout Sessions write access, and the first webhook did not apply. I fixed the key permission in the Stripe Dashboard and replayed a signed event until the Pro plan applied. I also added tests for the new listing mode and kept all 126 tests green.
- What I will learn next on my own: I will finish the distribution work (hosted privacy and terms, docs, support, icon and screenshots), deploy and verify the ChatGPT Worker, and turn this billing pattern into a reusable product for real clients.