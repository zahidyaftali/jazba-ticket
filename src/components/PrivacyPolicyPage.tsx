import React from "react";
import { useNavigate } from "react-router-dom";
import { Mail, PhoneCall, MapPin } from "lucide-react";

const link = "font-bold underline underline-offset-2";

const SECTIONS: Array<{ id: string; title: string; body: React.ReactNode }> = [
  {
    id: "6.1",
    title: "What We Collect",
    body: (
      <ul className="list-disc pl-5 space-y-2.5">
        <li>
          <strong className="font-bold">Account details:</strong> your name,
          email address and password (stored only in scrambled form by our
          sign-in provider), or your name, email and profile picture from Google
          if you sign in with Google; and a phone number if you give one.
        </li>
        <li>
          <strong className="font-bold">Orders:</strong> the events and tickets
          you book, the name and email the tickets are for, amounts, discount
          codes, refunds, and, if you send a ticket to a friend, their name and
          email so we can deliver it; when you accepted our terms, and when each ticket was
          scanned at the door.
        </li>
        <li>
          <strong className="font-bold">Payments:</strong> card payments are
          taken by Stripe — we never see or store your full card number. If you
          pay by Easypaisa, we receive the receipt screenshot you upload and your
          phone number so we can match your transfer.
        </li>
        <li>
          <strong className="font-bold">Choices you make:</strong> whether
          you&apos;d like updates from us or from an event&apos;s organiser,
          organisers and artists you follow, and waitlists you join.
        </li>
        <li>
          <strong className="font-bold">Organisers:</strong> business and
          contact details, bank details for payouts, and the events you list.
        </li>
        <li>
          <strong className="font-bold">Technical data:</strong> your IP address
          and browser type. Your sign-in is kept in your browser&apos;s storage.
          When you open an event page, your browser also notes (for 30 days)
          which of the organiser&apos;s links you came through, such as their
          Instagram link, and that page is counted as one visit a day. If you
          book, the link is saved with your order, so the organiser can see
          which links bring sales. Visits are only counted, never linked to
          you. Clearing your browser&apos;s site data removes the note.
        </li>
        <li>
          <strong className="font-bold">Cookies:</strong> if you accept cookies,
          Google Analytics and the Meta Pixel may count your visits and
          purchases and show whether our adverts work. They are never loaded
          unless you say yes, and you can change your mind under Cookie
          settings at the bottom of any page.
        </li>
        <li>
          <strong className="font-bold">Reviews:</strong> if you review an event,
          your stars and words are shown with your first name and the first
          letter of your last name.
        </li>
      </ul>
    ),
  },
  {
    id: "6.2",
    title: "How We Use It, and Why We're Allowed To",
    body: (
      <ul className="list-disc pl-5 space-y-2.5">
        <li>
          <strong className="font-bold">To sell and deliver your tickets</strong>{" "}
          — take payment, email your tickets, check them at the door, handle
          refunds, and tell you about changes to an event you&apos;ve booked
          (cancellation, new date, new venue). We need this to carry out our
          contract with you.
        </li>
        <li>
          <strong className="font-bold">To keep records</strong> the law
          requires, such as accounting and tax records (legal obligation).
        </li>
        <li>
          <strong className="font-bold">To prevent fraud and ticket touting</strong>,
          keep accounts secure and improve the site (our legitimate interests).
        </li>
        <li>
          <strong className="font-bold">To send you marketing</strong> — only if
          you&apos;ve said yes (consent). See 6.4.
        </li>
      </ul>
    ),
  },
  {
    id: "6.3",
    title: "Who We Share It With",
    body: (
      <>
        <ul className="list-disc pl-5 space-y-2.5">
          <li>
            <strong className="font-bold">The organiser of the event you book</strong>{" "}
            receives your name, email address, phone number (if you gave one),
            the tickets you bought and whether they&apos;ve been scanned. They use
            it to run the event: entry, contacting you about changes, and
            refunds. They may only send you marketing if you tick the box for it
            at checkout (see 6.4).
          </li>
          <li>
            <strong className="font-bold">Door staff</strong> see the name and
            ticket details on the ticket they scan.
          </li>
          <li>
            <strong className="font-bold">Artists or their management</strong>,
            when you send a booking enquiry.
          </li>
          <li>
            <strong className="font-bold">Service providers</strong> that run
            parts of the site for us, under contracts that limit what they can do
            with your data: Stripe (card payments), Google Firebase (sign-in and
            database), Vercel (website hosting and image storage), Zoho (email),
            Google Analytics and Meta (only if you accept cookies),
            and ipapi.co (your country, from your IP address, so prices show in
            your currency).
          </li>
          <li>
            <strong className="font-bold">Authorities</strong>, such as the
            police or HMRC, when the law requires it.
          </li>
        </ul>
        <p className="mt-3">
          <strong className="font-bold">We do not sell your personal data.</strong>
        </p>
      </>
    ),
  },
  {
    id: "6.4",
    title: "Marketing",
    body: (
      <>
        <p>
          We only send you news about events if you&apos;ve asked for it — for
          example by following an organiser — and every such email tells you how
          to stop them.
        </p>
        <p className="mt-3">
          At checkout you can also choose to hear from the event&apos;s organiser
          by email and/or WhatsApp. These boxes are optional and start unticked;
          buying a ticket never signs you up. We record what you agreed to, the
          exact wording shown and when, and pass it to that organiser only. For
          those messages the organiser is responsible for your data. You can
          withdraw at any time — use the organiser&apos;s unsubscribe link, reply
          STOP on WhatsApp, or email{" "}
          <a href="mailto:info@jazbatickets.com" className={link}>
            info@jazbatickets.com
          </a>{" "}
          and we&apos;ll tell the organiser.
        </p>
      </>
    ),
  },
  {
    id: "6.5",
    title: "Transfers Outside the UK",
    body: (
      <p>
        Some of our providers store or process data outside the UK, mainly in
        the United States and the European Economic Area. Where they do, we rely
        on the safeguards UK law provides — an adequacy decision (including the
        UK–US data bridge for certified companies) or the UK International Data
        Transfer Agreement or Addendum. For events in Pakistan, your booking
        details go to the organiser there so they can run the event.
      </p>
    ),
  },
  {
    id: "6.6",
    title: "How Long We Keep It",
    body: (
      <ul className="list-disc pl-5 space-y-2.5">
        <li>
          <strong className="font-bold">Orders, payments and refunds</strong>{" "}
          (including Easypaisa receipts): six years after the end of the
          financial year they belong to, as UK tax law requires.
        </li>
        <li>
          <strong className="font-bold">Your account:</strong> until you ask us
          to close it. Orders stay for the period above.
        </li>
        <li>
          <strong className="font-bold">Marketing choices:</strong> while
          they&apos;re in place, and for two years after you withdraw them, as a
          record that we respected your choice.
        </li>
        <li>
          <strong className="font-bold">Waitlists:</strong> until the event has
          taken place.
        </li>
        <li>
          <strong className="font-bold">Organiser bank details:</strong> while
          the organiser account is open; payout records for six years.
        </li>
      </ul>
    ),
  },
  {
    id: "6.7",
    title: "Keeping It Safe",
    body: (
      <p>
        Your data is sent over encrypted connections and stored with access
        limited to the people who need it. Organisers see only their own events
        and buyers. Every change to an organiser&apos;s bank details is emailed
        to them and checked by our team before any payment is made.
      </p>
    ),
  },
  {
    id: "6.8",
    title: "Your Rights",
    body: (
      <p>
        Under UK GDPR you can ask for a copy of your data, have it corrected or
        deleted, restrict or object to how we use it, take it to another
        provider, and withdraw consent at any time. Email{" "}
        <a href="mailto:info@jazbatickets.com" className={link}>
          info@jazbatickets.com
        </a>{" "}
        — we&apos;ll reply within one month. If you&apos;re unhappy with how
        we&apos;ve handled your data, you can complain to the ICO (
        <a href="https://ico.org.uk" target="_blank" rel="noopener noreferrer" className={link}>
          ico.org.uk
        </a>
        ).
      </p>
    ),
  },
  {
    id: "6.9",
    title: "Changes to This Policy",
    body: (
      <p>
        If we change how we use your data, we&apos;ll update this page and the
        date at the top. For significant changes, we&apos;ll also tell you by
        email.
      </p>
    ),
  },
];

export default function PrivacyPolicyPage() {
  const navigate = useNavigate();

  return (
    <div
      className="jz-page bg-white min-h-screen text-black pb-24"
      id="privacy-policy-page"
    >
      {/* ── HERO — dark band ──────────────────────────────────── */}
      <section className="relative bg-[#121212] min-h-[360px] px-4 sm:px-6 md:px-8 overflow-hidden z-10 flex items-center py-20">
        <div className="absolute inset-0 z-0 select-none overflow-hidden">
          <img
            src="https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?q=80&w=1600&auto=crop&fit=crop"
            alt="Live concert crowd"
            className="w-full h-full object-cover opacity-25"
            referrerPolicy="no-referrer"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-neutral-950/85 to-neutral-950/45" />
        </div>
        <div className="max-w-7xl mx-auto w-full relative z-10 text-left space-y-4">
          <div className="inline-flex items-center gap-2 text-[11px] font-bold tracking-wide text-neutral-400 bg-white/5 backdrop-blur-md px-3.5 py-1.5">
            <span
              onClick={() => navigate("/")}
              className="hover:text-white cursor-pointer transition-colors"
            >
              Home
            </span>
            <span>/</span>
            <span className="text-white">Privacy policy</span>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-display font-bold tracking-tight leading-[0.95] max-w-3xl text-white">
            Privacy <span className="text-[#ffed00]">Policy</span>
          </h1>
          <p className="text-neutral-300 font-normal text-sm sm:text-base max-w-2xl leading-relaxed">
            Jazba Entertainment Ltd ("Jazba Tickets", "we", "us") is the data
            controller for personal data collected through Jazba Tickets. We
            handle your data in line with UK GDPR and the Data Protection Act
            2018.
          </p>
          <span className="inline-block text-[11px] font-bold text-white/50">
            Last updated: 18 December 2026
          </span>
        </div>
      </section>

      {/* ── SECTIONS — white catalogue ────────────────────────── */}
      <section className="px-4 sm:px-6 md:px-8 pt-14">
        <div className="max-w-4xl mx-auto">
          {SECTIONS.map((s) => (
            <div
              key={s.id}
              className="py-8"
            >
              <h2 className="font-display font-bold text-xl leading-tight flex items-baseline gap-3">
                <span className="text-[#8a8a8a] font-bold text-sm shrink-0">
                  {s.id}
                </span>
                {s.title}
              </h2>
              <div className="text-sm text-[#444] leading-relaxed mt-4">
                {s.body}
              </div>
            </div>
          ))}

          {/* 6.5 Contact */}
          <div className="bg-black text-white p-6 sm:p-8 mt-12">
            <h3 className="font-display font-bold text-xl flex items-baseline gap-3">
              <span className="text-white/50 font-bold text-sm shrink-0">
                6.10
              </span>
              Contact Us
            </h3>
            <div className="mt-5 space-y-2.5 text-sm font-bold">
              <span className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-[#ffed00] shrink-0 mt-0.5" />{" "}
                Jazba Entertainment Ltd (company no. 08116770), Birmingham, United Kingdom
              </span>
              <span className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#ffed00]" />{" "}
                info@jazbatickets.com
              </span>
              <span className="flex items-center gap-2">
                <PhoneCall className="w-4 h-4 text-[#ffed00]" />{" "}
                +44(0)3335777014
              </span>
            </div>
            <button
              onClick={() => navigate("/terms-of-use")}
              className="mt-6 text-sm font-bold text-white hover:text-[#ffed00] transition-colors cursor-pointer underline underline-offset-2"
            >
              Read our Terms of Use →
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
