"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Check, CircleCheck, FileSearch, Lock, Phone, ShieldCheck, Users } from "lucide-react";
import { SUPPORT_EMAIL, SUPPORT_PHONE, SUPPORT_TEL } from "../lib/contact";
import { LiveCards, LiveStrip, type LiveSummary } from "./resolution-impact";

// The landing page's sections (styles: app/landing.css), from the design in Relive_Landing_Preview.html.

// Same list the backend accepts (CONCERN_OPTIONS in @relive/shared); the answers personalise the dashboard summary.
const CONCERNS = [
  "I am struggling with overdue payments",
  "I want to explore closing my debts",
  "My monthly repayments are too high",
  "Something in my report looks wrong",
  "I need help speaking to my lenders",
  "I am not sure where to start",
];
// Picking a concern brings its closest story to the front and keeps it there (auto-rotation stops).
const STORY_FOR_CONCERN = [0, 4, 1, 3, 2, 5];

const SLIDES = [
  { src: "/hero/story1.webp", tag: "Repayment difficulty", title: "Income down.", accent: "EMIs unchanged.", body: "Tell us what has changed. Let us help you explore a practical way forward.", note: "Your situation deserves to be heard." },
  { src: "/hero/story2.webp", tag: "Microfinance & group loans", title: "Group-loan", accent: "instalments getting difficult?", body: "Reduced earnings or a payment problem? Explain it in your own words.", note: "Speak in a language you are comfortable with." },
  { src: "/hero/story3.webp", tag: "Payment not reflected", title: "Payment made.", accent: "Still overdue?", body: "Get help checking the evidence and asking for your account record to be reviewed.", note: "Start with what does not look right." },
  { src: "/hero/story4.webp", tag: "Unfamiliar account", title: "Not your loan?", accent: "Why is it on your report?", body: "Let us help verify the account and work out the next step for a dispute.", note: "Checking first. Not jumping to conclusions." },
  { src: "/hero/story5.webp", tag: "Old-loan settlement", title: "Could not pay then.", accent: "Have some money now?", body: "Explore whether your lender will consider settling your old loan for less.", note: "Settlement requires lender agreement." },
  { src: "/hero/story6.webp", tag: "New-loan difficulty", title: "New loan", accent: "not getting approved?", body: "Understand the stated reasons and the existing account issues worth reviewing.", note: "A clearer next step, not a loan guarantee." },
];

const TRUST = ["No impact on your credit score", "About three minutes", "Real people to help"];

const Tick = ({ size = 14 }: { size?: number }) => <Check className="ico" size={size} strokeWidth={3} aria-hidden="true" />;

type HeroProps = {
  concern: string;
  onConcern: (concern: string) => void;
  details: string;
  onDetails: (details: string) => void;
  onStart: () => void;
  summary: LiveSummary;
};

/**
 * Dark hero: each story's words on the left over the "What brings you to Relive" chips, its photo at the front of the
 * deck on the right, the live strip along the bottom. The deck moves on when the current dot fills (5 s, CSS), pauses
 * while hovered, and stops once a concern is picked; reduced motion stops it too (no animation, so no animationend).
 */
export function LandingHero({ concern, onConcern, details, onDetails, onStart, summary }: HeroProps) {
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const current = SLIDES[slide];

  return (
    <section className="hero">
      <div className="hbg" aria-hidden="true" />
      <div className="glow g1" aria-hidden="true" />
      <div className="glow g2" aria-hidden="true" />
      <h1 className="vh">Relive helps you understand your debt and find a practical way forward.</h1>

      <div className="wrap heroGrid">
        <div className="hl">
          <p className="htag">
            <span className="edot" aria-hidden="true" />
            <span key={slide} className="sx">
              {current.tag}
            </span>
          </p>
          {/* Keyed by slide, so each change replays the words' entrance. */}
          <div className="hstack">
            <p key={`t${slide}`} className="ttl dsp sw">
              {current.title}{" "}
              <span className="acc">
                <span className="un">{current.accent}</span>
              </span>
            </p>
            <p key={`b${slide}`} className="sbody sw dl1">
              {current.body}
            </p>
            <p key={`n${slide}`} className="snote sw dl2">
              <ShieldCheck className="ico" size={18} aria-hidden="true" />
              {current.note}
            </p>
          </div>

          <div className="qrow">
            <p className="qlab" id="concern-question">
              What brings you to Relive today?
            </p>
            <span className="stepB">Step 1 of 3</span>
          </div>
          <div className="chips" id="start" role="group" aria-labelledby="concern-question">
            {CONCERNS.map((option, i) => (
              <button
                key={option}
                type="button"
                className={option === concern ? "chip on" : "chip"}
                aria-pressed={option === concern}
                onClick={() => {
                  onConcern(option);
                  setSlide(STORY_FOR_CONCERN[i]);
                }}
              >
                <Check className="ico" aria-hidden="true" />
                {option}
              </button>
            ))}
          </div>
          <div className="scif">
            {concern && (
              <div className="more">
                <label htmlFor="concern-details" className="talab">
                  Tell us in your own words <span>Optional</span>
                </label>
                <textarea
                  id="concern-details"
                  className="ta"
                  rows={2}
                  maxLength={800}
                  value={details}
                  onChange={(e) => onDetails(e.target.value)}
                  placeholder="For example: I want to close my debts, but I do not know which lender to approach first."
                />
              </div>
            )}
          </div>
          <div className="ctaRow">
            <button type="button" className="btn btnE btnGo" onClick={onStart}>
              Start My Journey
              <span className="arc">
                <ArrowRight className="ico" size={18} aria-hidden="true" />
              </span>
            </button>
            <ul className="trust">
              {TRUST.map((item) => (
                <li key={item}>
                  <Tick />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div
          className={`stage${paused ? " paused" : ""}${concern ? " locked" : ""}`}
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          <span className="halo" aria-hidden="true" />
          <span className="halo halo2" aria-hidden="true" />
          {SLIDES.map((story, i) => {
            const position = (i - slide + SLIDES.length) % SLIDES.length; // 0 front, 1 right, 5 left, 2-4 hidden
            return (
              <button
                key={story.src}
                type="button"
                className={`dk p${position}`}
                aria-label={`Show story: ${story.tag}`}
                tabIndex={position >= 2 && position <= 4 ? -1 : undefined}
                onClick={() => setSlide(i)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- static files in public/, nothing for next/image to optimise */}
                <img src={story.src} alt="" width={244} height={286} draggable={false} />
                <span className="dcap">{story.tag}</span>
              </button>
            );
          })}

          <LiveCards summary={summary} />

          <div className="dots">
            {SLIDES.map((story, i) => (
              <button
                key={story.src}
                type="button"
                className="dotB"
                aria-label={`Story ${i + 1} of ${SLIDES.length}: ${story.tag}`}
                aria-current={i === slide || undefined}
                onClick={() => setSlide(i)}
              >
                <span className={i === slide ? "dot on" : "dot"}>
                  <span className="dfill" onAnimationEnd={i === slide ? () => setSlide((i + 1) % SLIDES.length) : undefined} />
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <LiveStrip summary={summary} />
    </section>
  );
}

/** Step 2's picture: the same four accounts as on a credit report, then re-ordered by what needs attention first. */
function SortDemo() {
  const [sorted, setSorted] = useState(false);
  const [auto, setAuto] = useState(true); // flips by itself until a button is used
  useEffect(() => {
    if (!auto || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setSorted((value) => !value), 3600);
    return () => clearInterval(timer);
  }, [auto]);
  const choose = (value: boolean) => {
    setAuto(false);
    setSorted(value);
  };
  return (
    <div className="jill">
      <div className="seg" role="group" aria-label="How your accounts are ordered">
        <button type="button" className={sorted ? "sg" : "sg on"} aria-pressed={!sorted} onClick={() => choose(false)}>
          As on your report
        </button>
        <button type="button" className={sorted ? "sg on" : "sg"} aria-pressed={sorted} onClick={() => choose(true)}>
          With Relive
        </button>
      </div>
      <div className={sorted ? "rows sorted" : "rows"}>
        <div className="row rA">
          <span>Personal loan</span>
          <span className="tag gr">On track</span>
        </div>
        <div className="row rB">
          <span>Credit card</span>
          <span className="tag am">Needs attention first</span>
        </div>
        <div className="row rC">
          <span>Group loan</span>
          <span className="tag gr">On track</span>
        </div>
        <div className="row rD">
          <span>Two-wheeler loan</span>
          <span className="tag am">Needs attention</span>
        </div>
      </div>
    </div>
  );
}

export function HowItWorks() {
  return (
    <section id="how-it-works" className="how">
      <div className="wrap">
        <div className="hhead reveal">
          <div>
            <p className="eyebrow">
              <span className="edot" aria-hidden="true" />A practical path forward
            </p>
            <h2 className="h2 dsp">How Relive works</h2>
          </div>
          <div>
            <p className="lead" style={{ margin: 0 }}>
              From the first worry to a clear next step.
            </p>
            <ul className="nos">
              {["No passwords", "No unwanted agent calls", "No hidden sign-ups"].map((item) => (
                <li key={item}>
                  <Tick />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="jr">
          <div className="jline" aria-hidden="true">
            <span className="jdot" />
          </div>
          <ol className="jgrid">
            <li className="jc reveal">
              <span className="jn dsp">1</span>
              <div className="jcard">
                <div className="jill" aria-hidden="true">
                  <p className="illT">What brings you to Relive today?</p>
                  <p className="mchip">
                    <Tick />
                    My monthly repayments are too high
                  </p>
                  <p className="mchip m2">
                    <Tick />I want to explore closing my debts
                  </p>
                  <p className="mchip m3">
                    <Tick />I am not sure where to start
                  </p>
                  <div className="vline">
                    <span className="vp">
                      <Tick size={13} />
                      Mobile number verified
                    </span>
                    <span className="vp">
                      <Tick size={13} />
                      PAN verified
                    </span>
                  </div>
                </div>
                <h3 className="jt dsp">Tell us what is weighing on you</h3>
                <p className="jp">Choose your main concern, then verify your mobile number and PAN. It takes about three minutes.</p>
              </div>
            </li>

            <li className="jc reveal">
              <span className="jn dsp">2</span>
              <div className="jcard">
                <SortDemo />
                <h3 className="jt dsp">See your debt clearly</h3>
                <p className="jp">
                  We fetch your credit report with a soft enquiry, so your score is not affected, and arrange your accounts by what needs attention first.
                </p>
              </div>
            </li>

            <li className="jc reveal">
              <span className="jn dsp">3</span>
              <div className="jcard">
                <div className="jill ctr" aria-hidden="true">
                  <div className="callW">
                    <span className="pr" />
                    <span className="pr p2" />
                    <span className="pr p3" />
                    <span className="phone">
                      <Phone className="ico" size={24} />
                    </span>
                  </div>
                  <div className="vrow">
                    <span>Call about this account</span>
                    <span className="ok">
                      <Tick />
                      Requested
                    </span>
                  </div>
                  <p className="illF">
                    <Users className="ico" size={16} />
                    Real people to help
                  </p>
                </div>
                <h3 className="jt dsp">Get help moving forward</h3>
                <p className="jp">Request a call from the Relive team about any account, and prepare for the conversation with your lender.</p>
              </div>
            </li>
          </ol>
        </div>
      </div>
    </section>
  );
}

const PRIVACY_POINTS = [
  { icon: Lock, title: "Encrypted end to end", text: "Your data is encrypted in transit and at rest." },
  { icon: ShieldCheck, title: "Your consent, every time", text: "We only fetch your report with your explicit, time-stamped consent." },
  { icon: CircleCheck, title: "Never sold", text: "We do not sell your data to telemarketers or lenders." },
  { icon: FileSearch, title: "Full audit trail", text: "Every access to your report is logged." },
];

export function Security() {
  return (
    <section id="security" className="sec">
      <div className="glow g3" aria-hidden="true" />
      <div className="wrap secGrid">
        <div className="reveal">
          <p className="eyebrow lt">
            <span className="edot" aria-hidden="true" />
            Security &amp; privacy
          </p>
          <h2 className="h2 lt dsp">Your financial privacy is non-negotiable</h2>
          <p className="lead lt" style={{ maxWidth: 460 }}>
            Debt is personal. Your report and what you tell us are used only to help you, and only with your permission.
          </p>
          <div className="lockW" aria-hidden="true">
            <span className="lring" />
            <span className="lcore">
              <Lock className="ico" size={30} />
            </span>
          </div>
        </div>
        <ul className="gcards">
          {PRIVACY_POINTS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="reveal">
              <div className="gcard">
                <span className="gtile">
                  <Icon className="ico" size={22} aria-hidden="true" />
                </span>
                <h3 className="gh dsp">{title}</h3>
                <p className="gp">{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function FinalCta() {
  return (
    <section className="fin">
      <span className="orb o1" aria-hidden="true" />
      {/* The Relive mark, faint, with its centre dot pulsing */}
      <svg className="mark" viewBox="0 0 77 84" aria-hidden="true">
        <g fill="#12301f" opacity="0.1">
          <rect x="16" y="6" width="46" height="5" />
          <rect x="14" y="73" width="50" height="5" />
          <rect x="10.1113" y="16.0111" width="52.5928" height="5" transform="rotate(90.1275 10.1113 16.0111)" />
          <rect x="72.1171" y="16.0111" width="52.5928" height="5" transform="rotate(90.1275 72.1171 16.0111)" />
          <rect x="66.9066" y="14.3541" width="79.3051" height="5" transform="rotate(132.129 66.9066 14.3541)" />
          <rect x="63.8987" y="73.4351" width="33.9481" height="5" transform="rotate(-132.417 63.8987 73.4351)" />
          <ellipse cx="69" cy="75.5" rx="8" ry="8.5" />
          <ellipse cx="69" cy="8.5" rx="8" ry="8.5" />
          <ellipse cx="8" cy="8.5" rx="8" ry="8.5" />
          <ellipse cx="8" cy="75.5" rx="8" ry="8.5" />
        </g>
        <ellipse className="mdot" cx="38.5" cy="42" rx="11.5" ry="12" fill="#e0a22b" opacity="0.75" />
      </svg>
      <div className="wrap reveal">
        <p className="eyebrow finE">One step at a time</p>
        <p className="finT dsp">
          You do not have to decide which lender to pay first today. <strong>Start by understanding your situation.</strong>
        </p>
        <div className="finRow">
          <a className="btn btnD" href="#start">
            Let&rsquo;s get started
            <ArrowRight className="ico arw" size={18} aria-hidden="true" />
          </a>
          <ul className="trustD">
            {TRUST.slice(0, 2).map((item) => (
              <li key={item}>
                <Tick size={15} />
                {item}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className="foot">
      <div className="wrap footIn">
        <div className="frow">
          <div style={{ maxWidth: 380 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- static SVG, nothing for next/image to optimise */}
            <img src="/relive-logo.svg" alt="Relive" width={105} height={30} className="flogo" />
            <p className="ftxt">Relive helps you understand your debt and find a practical way forward.</p>
            <p className="fcon">
              <a className="fcl" href={`mailto:${SUPPORT_EMAIL}`}>
                {SUPPORT_EMAIL}
              </a>
              <a className="fcl" href={`tel:${SUPPORT_TEL}`}>
                {SUPPORT_PHONE}
              </a>
            </p>
          </div>
          <nav className="fnav" aria-label="Footer">
            <a className="fl0" href="#how-it-works">
              How it works
            </a>
            <a className="fl0" href="#security">
              Security
            </a>
            <a className="fl0" href="/privacy-policy" target="_blank" rel="noopener noreferrer">
              Privacy Policy
            </a>
            <a className="fl0" href="/terms-conditions" target="_blank" rel="noopener noreferrer">
              Terms of Service
            </a>
          </nav>
        </div>
        <div className="fbot">
          <p>© 2026 Relive Inc. All rights reserved.</p>
          <p>Relive does not guarantee a settlement, reduced dues or a score increase. Any arrangement needs your lender&rsquo;s approval.</p>
        </div>
      </div>
    </footer>
  );
}
