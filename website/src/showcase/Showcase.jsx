import Head from "@docusaurus/Head";
import useBaseUrl from "@docusaurus/useBaseUrl";
import { useEffect, useRef } from "react";
import chapters from "./chapters.json";
import "./showcase.css";

const PAGES = [["overview", "The story"], ...chapters.flatMap((c) => c.pages)];

function A({ to, ...rest }) {
  return <a href={useBaseUrl(to)} {...rest} />;
}

function Fig({ img, w, h, title }) {
  const src = useBaseUrl(`showcase-img/${img}.webp`);
  return (
    <figure className={img.startsWith("m-") ? "sc-phone" : "sc-shot"}>
      <a href={src} title="Open the full picture">
        <img src={src} width={w} height={h} alt={title} />
      </a>
      <figcaption>
        {title} <span className="sc-zoom">· select the picture to see it full size</span>
      </figcaption>
    </figure>
  );
}

function Contents({ page }) {
  return (
    <>
      {chapters.map((c) => (
        <div key={c.name}>
          <p className="sc-menu__cat">{c.name}</p>
          <ul>
            {c.pages.map(([slug, title]) => (
              <li key={slug}>
                <A
                  to={`showcase/${slug}.html`}
                  aria-current={slug === page ? "page" : undefined}
                >
                  {title}
                </A>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

// The top of a page: where you are, and the pages either side, without competing
// with the headline. The full buttons stay at the bottom.
function Steps({ page }) {
  const at = PAGES.findIndex(([slug]) => slug === page);
  const prev = PAGES[at - 1];
  const next = PAGES[at + 1];
  return (
    <nav className="sc-steps" aria-label="Previous and next page">
      {prev ? <A to={`showcase/${prev[0]}.html`}>← {prev[1]}</A> : <span />}
      <span className="sc-steps__at">{at ? `${at} of ${PAGES.length - 1}` : ""}</span>
      {next ? <A to={`showcase/${next[0]}.html`}>{next[1]} →</A> : <span />}
    </nav>
  );
}

function Pager({ page }) {
  const at = PAGES.findIndex(([slug]) => slug === page);
  const prev = PAGES[at - 1];
  const next = PAGES[at + 1];
  return (
    <nav className="sc-actions" aria-label="Pages of the story">
      {prev && (
        <A className="btn btn-outline" to={`showcase/${prev[0]}.html`}>
          ← {prev[1]}
        </A>
      )}
      {next && (
        <A className="btn btn-accent" to={`showcase/${next[0]}.html`}>
          Next: {next[1]} →
        </A>
      )}
    </nav>
  );
}

export default function Showcase({ page, heading, story, pictures, see, why }) {
  const overview = page === "overview";
  const category = chapters.find((c) => c.pages.some(([slug]) => slug === page));
  const title = overview ? "A day at your hospital, with AppWithAI" : heading;
  const phones = !overview && pictures[0].img.startsWith("m-");
  // Every page is its own document, so the menu would start at its top each time:
  // bring the page being read into the middle of it.
  const menu = useRef(null);
  useEffect(() => {
    const current = menu.current?.querySelector('[aria-current="page"]');
    if (current) {
      menu.current.scrollTop = current.offsetTop - menu.current.clientHeight / 2;
    }
  }, []);
  return (
    <>
      <Head>
        <html lang="en" />
        <title>{`${title} — AppWithAI`}</title>
        <meta
          name="description"
          content={
            overview
              ? "How a hospital could run on software generated from its own description, told as a story for doctors and hospital administrators."
              : story
          }
        />
        <link rel="icon" href={useBaseUrl("favicon.svg")} type="image/svg+xml" />
        <link rel="stylesheet" href={useBaseUrl("assets/css/style.css")} />
        <link rel="stylesheet" href={useBaseUrl("assets/css/dark-theme.css")} />
      </Head>
      <header className="sc-bar">
        <A to="index.html" className="logo" aria-label="AppWithAI — home">
          <span className="logo-mark" aria-hidden="true">
            A
          </span>
          <span className="logo-word">
            App<span className="logo-word-dim">With</span>
            <span className="logo-word-ai">AI</span>
          </span>
        </A>
        <nav aria-label="Site">
          <A to="showcase/overview.html">The story</A>
          <A to="try-it-yourself.html">Try It Yourself</A>
          <A to="contact.html">Talk to us</A>
        </nav>
      </header>
      <div className={overview ? "sc sc--overview" : "sc"}>
        <details className="sc-menu sc-menu--small">
          <summary>All pages of the story</summary>
          <Contents page={page} />
        </details>
        <aside className="sc-menu sc-menu--wide" ref={menu}>
          <A to="showcase/overview.html" aria-current={overview ? "page" : undefined}>
            The story
          </A>
          <Contents page={page} />
        </aside>
        <main className="sc-main">
          <Steps page={page} />
          {overview ? (
            <>
              <p className="sc-eyebrow">For doctors and hospital administrators</p>
              <h1>One morning at Riverside General</h1>
              <p className="sc-lede">
                A patient arrives, a doctor is between two wards, someone needs a free bed, and a
                manager wants to know how the week is going. This is that morning, screen by screen.
                Riverside is an invented hospital, and yours will differ.
              </p>
              <p className="sc-lede">
                Its software was not written by hand. The hospital was described: what it records,
                the steps each case goes through, and who may do what. AppWithAI generated the
                hospital system, a reporting tool, a phone app and a chat assistant from that.
              </p>
              <div className="sc-pictures">
                <Fig
                  img="app-record-appointment"
                  w={1600}
                  h={1000}
                  title="A patient’s visit in the hospital system: checked in, with the next step as a button"
                />
              </div>
              <section className="sc-shortcuts" aria-labelledby="shortcuts">
                <h2 id="shortcuts">There is also a phone app and a chat assistant</h2>
                <p>
                  Besides the screens on a computer, staff can use the hospital system from a phone,
                  or simply ask a chat assistant for what they need. To see these first, skip the
                  computer screens:
                </p>
                <p>
                  Can an agent do something it should not? See{" "}
                  <A to="showcase/chat-safety.html">how it is kept inside your workflows</A>.
                </p>
                <p className="sc-shortcuts__links">
                  <A className="btn btn-accent" to="showcase/mobile-start.html">
                    See the phone app →
                  </A>
                  <A className="btn btn-accent" to="showcase/chat-start.html">
                    See the chat assistant →
                  </A>
                </p>
              </section>
              <div className="sc-chapters">
                <Contents page={page} />
              </div>
            </>
          ) : (
            <>
              <p className="sc-eyebrow">{category.name}</p>
              <h1>{heading}</h1>
              <p className="sc-lede">{story}</p>
              <div className={phones ? "sc-pictures sc-pictures--phones" : "sc-pictures"}>
                {pictures.map((p) => (
                  <Fig key={p.img} {...p} />
                ))}
              </div>
              <h2>What you are looking at</h2>
              <ul className="sc-see">
                {see.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="sc-why">
                <b>Why it matters.</b> {why}
              </p>
            </>
          )}
          <Pager page={page} />
          <section className="sc-end">
            <h2>Would this suit your hospital?</h2>
            <p>
              Tell us how your hospital works. The software is generated from that description, so it
              can follow your way of working.
            </p>
            <p className="sc-actions">
              <A className="btn btn-accent" to="contact.html">
                Talk to us
              </A>
              <A className="btn btn-outline" to="try-it-yourself.html">
                Try it yourself
              </A>
            </p>
            <p className="sc-note">
              The story is illustrative: Riverside General Hospital and everyone in it are invented,
              and the pictures are screenshots of software generated by AppWithAI with made-up data.
              Record names were set in normal case, some demo records were adjusted, and the phone’s
              screens and reports were chosen, before the pictures were taken. AppWithAI is
              experimental software, not fully tested, and is not a certified medical or clinical
              system.
            </p>
          </section>
        </main>
      </div>
    </>
  );
}
