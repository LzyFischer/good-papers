import type { Metadata } from "next";
import { CopyLine } from "@/components/AgentsPanel";
import { BIBTEX, PAPER } from "@/lib/cite";
import { ContactForm } from "./ContactForm";

export const metadata: Metadata = { title: "Contact", description: "Report a bug, question a score or suggest an idea." };

export default function ContactPage() {
  return (
    <main className="how">
      <section className="how-hero">
        <div className="wrap">
          <span className="how-kicker">Contact</span>
          <h1>Tell us what you think</h1>
          <p>A bug, a score that looks wrong, an idea for the site: every message is read by{" "}
            <a href="https://lzyfischer.github.io/">Zhenyu Lei</a>, who builds Good Papers.</p>
        </div>
      </section>
      <div className="wrap how-layout">
        <div className="how-body">
          <section className="how-sec">
            <ContactForm />
          </section>
          <section id="cite" className="how-sec">
            <h2>Cite Good Papers</h2>
            <p>
              Using the site or its scores in your work? Please cite{" "}
              <a href={PAPER}>Good Papers: Telling Which Research Papers Are Worth Reading</a> (WSDM 2027 Demo Track):
            </p>
            <div className="how-cite">
              <CopyLine text={BIBTEX} />
            </div>
          </section>
          <section className="how-sec how-foot">
            <p>
              Prefer GitHub? <a href="https://github.com/LzyFischer/good-papers/issues/new">Open an issue</a>. Issues there are public.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
