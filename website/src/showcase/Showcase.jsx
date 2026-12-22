import Head from "@docusaurus/Head";
import useBaseUrl from "@docusaurus/useBaseUrl";
import { useEffect, useRef } from "react";
import hospital from "./hospital.jsx";
import "./showcase.css";

// A story is one set of pages: where they live, its chapters and the words that are
// about that business rather than about the page frame (hospital.jsx, crm.jsx).
const pagesOf = (story) => [["overview", "The story"], ...story.chapters.flatMap((c) => c.pages)];

function A({ to, ...rest }) {
  return <a href={useBaseUrl(to)} {...rest} />;
}

function Fig({ img, w, h, title, dir }) {
  const src = useBaseUrl(`${dir}/${img}.webp`);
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

function Contents({ story, page }) {
  return (
    <>
      {story.chapters.map((c) => (
        <div key={c.name}>
          <p className="sc-menu__cat">{c.name}</p>
          <ul>
            {c.pages.map(([slug, title]) => (
              <li key={slug}>
                <A
                  to={`${story.base}/${slug}.html`}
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
function Steps({ story, page }) {
  const PAGES = pagesOf(story);
  const at = PAGES.findIndex(([slug]) => slug === page);
  const prev = PAGES[at - 1];
  const next = PAGES[at + 1];
  return (
    <nav className="sc-steps" aria-label="Previous and next page">
      {prev ? <A to={`${story.base}/${prev[0]}.html`}>← {prev[1]}</A> : <span />}
      <span className="sc-steps__at">{at ? `${at} of ${PAGES.length - 1}` : ""}</span>
      {next ? <A to={`${story.base}/${next[0]}.html`}>{next[1]} →</A> : <span />}
    </nav>
  );
}

function Pager({ story, page }) {
  const PAGES = pagesOf(story);
  const at = PAGES.findIndex(([slug]) => slug === page);
  const prev = PAGES[at - 1];
  const next = PAGES[at + 1];
  return (
    <nav className="sc-actions" aria-label="Pages of the story">
      {prev && (
        <A className="btn btn-outline" to={`${story.base}/${prev[0]}.html`}>
          ← {prev[1]}
        </A>
      )}
      {next && (
        <A className="btn btn-accent" to={`${story.base}/${next[0]}.html`}>
          Next: {next[1]} →
        </A>
      )}
    </nav>
  );
}

export default function Showcase({
  of: book = hospital,
  page,
  heading,
  story,
  pictures,
  see,
  why,
}) {
  const overview = page === "overview";
  const category = book.chapters.find((c) => c.pages.some(([slug]) => slug === page));
  const title = overview ? book.title : heading;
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
          content={overview ? book.description : story}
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
          <A to={`${book.base}/overview.html`}>The story</A>
          <A to="try-it-yourself.html">Try It Yourself</A>
          <A to="contact.html">Talk to us</A>
        </nav>
      </header>
      <div className={overview ? "sc sc--overview" : "sc"}>
        <details className="sc-menu sc-menu--small">
          <summary>All pages of the story</summary>
          <Contents story={book} page={page} />
        </details>
        <aside className="sc-menu sc-menu--wide" ref={menu}>
          <A to={`${book.base}/overview.html`} aria-current={overview ? "page" : undefined}>
            The story
          </A>
          <Contents story={book} page={page} />
        </aside>
        <main className="sc-main">
          <Steps story={book} page={page} />
          {overview ? (
            <>
              <p className="sc-eyebrow">{book.audience}</p>
              <h1>{book.headline}</h1>
              <p className="sc-lede">{book.lede}</p>
              <section className="sc-shortcuts" aria-labelledby="shortcuts">
                <h2 id="shortcuts">There is also a phone app and a chat assistant</h2>
                <p>
                  Besides the screens on a computer, staff can use {book.system} from a phone, or
                  simply ask a chat assistant for what they need. To see these first, skip the
                  computer screens:
                </p>
                <p>
                  Can an agent do something it should not? See{" "}
                  <A to={`${book.base}/chat-safety.html`}>how it is kept inside your workflows</A>.
                </p>
                <p className="sc-shortcuts__links">
                  <A className="btn btn-accent" to={`${book.base}/mobile-start.html`}>
                    See the phone app →
                  </A>
                  <A className="btn btn-accent" to={`${book.base}/chat-start.html`}>
                    See the chat assistant →
                  </A>
                </p>
              </section>
              <div className="sc-pictures">
                <Fig dir={book.images} {...book.hero} />
              </div>
              <div className="sc-chapters">
                <Contents story={book} page={page} />
              </div>
            </>
          ) : (
            <>
              <p className="sc-eyebrow">{category.name}</p>
              <h1>{heading}</h1>
              <p className="sc-lede">{story}</p>
              <div className={phones ? "sc-pictures sc-pictures--phones" : "sc-pictures"}>
                {pictures.map((p) => (
                  <Fig key={p.img} dir={book.images} {...p} />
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
          <Pager story={book} page={page} />
          <section className="sc-end">
            <h2>{book.ask}</h2>
            <p>{book.askText}</p>
            <p className="sc-actions">
              <A className="btn btn-accent" to="contact.html">
                Talk to us
              </A>
              <A className="btn btn-outline" to="try-it-yourself.html">
                Try it yourself
              </A>
            </p>
            <p className="sc-note">{book.note}</p>
          </section>
        </main>
      </div>
    </>
  );
}
