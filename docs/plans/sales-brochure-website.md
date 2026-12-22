# Plan: the AppWithAI sales brochure ("Showcase")

A picture-led website for business leaders, built with the Docusaurus site in `website/` and published at
`/showcase/`. The hospital management system is the example; **AppWithAI is the subject**.

## Message

You describe the business once. You get the application, the reporting platform, the chat assistant and the
phone app from that one description. Every page answers "what do I get?", never "how does a hospital work?".

## Pages

| Page | Question it answers | Pictures |
|---|---|---|
| `showcase/index.html` | What is this, and what do I get? | One hero, then one or two of each product |
| `showcase/describe.html` | What do I have to provide? | The description beside the screen it became |
| `showcase/application.html` | What do my staff work in? | Sign-in, dashboard, lists, search, forms, create/edit/delete, action buttons, administration |
| `showcase/reporting.html` | How do I see how we are doing? | Dashboards, reports, charts, queries, who may see what |
| `showcase/chat.html` | Can people just ask? | A question, the live list/form/report inside the chat, a change confirmed by the person |
| `showcase/mobile.html` | What about people on the move? | Phone screens: home, search, record, edit, report |

## Method

1. Generate from `common/language/examples/hospital-management-system.eml.mmd` with the chat assistant and
   the phone app, on Bun and PostgreSQL, with the reporting platform beside it.
2. Seed demonstration data, and drive all four products in Chromium.
3. Every picture is a real screenshot of the running system. No mock-ups, no drawn screens. Numbers in the
   text come from the model or the running application.
4. Write the pages as plain HTML (as every page in `website/` is), scoped styles in `showcase/showcase.css`.
5. Build with Docusaurus, run the website's own checks, look at every page at desktop and phone width.

## Rules for the copy

- Short sentences, business words, no invented customers, quotes, prices or savings.
- Say that the data is demonstration data and that the software is experimental, as the rest of the site does.

## Revised after review (2026-12-22)

The picture gallery was replaced by a story for doctors and hospital administrators: one page per
screen (38 in all), grouped by hospital function, with the phone and the chat assistant as their own
groups. Each page says what the reader is looking at and why it matters. The page list is
`website/src/showcase/chapters.json`.
