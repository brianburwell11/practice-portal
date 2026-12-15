import { Link } from 'react-router-dom';
import { LOCKED_SONGS_TERMS, TERMS_EFFECTIVE } from '../../config/legal';
import { LegalPage, Mail, Section, SubSection } from './LegalPage';

const CONTACT = 'legal@practiceportal.app';

/**
 * /legal/terms. Like the privacy policy, written against what the app does —
 * bands, roles, uploads — and updated when that changes.
 */
export function TermsOfService() {
  const mail = <Mail to={CONTACT} />;
  const privacy = <Link to="/legal/privacy" className="text-blue-400 hover:text-blue-300">Privacy Policy</Link>;
  const plansGuide = <Link to="/help/plans-and-billing" className="text-blue-400 hover:text-blue-300">Plans and billing</Link>;

  return (
    <LegalPage title="Terms of Service" effective={TERMS_EFFECTIVE}>
      <p>
        These terms cover your use of Practice Portal (<span className="text-gray-100">practiceportal.app</span>), a
        rehearsal tool for bands. By using the site you agree to them. If you don’t agree, please don’t use it.
        Questions go to {mail}.
      </p>

      <Section title="The service">
        <p>Practice Portal lets bands keep stems, sheet music, lyrics, notes and setlists in one place and practice along with them.</p>
        <p>Every band can use the Free plan at no cost. Paid plans give a band room for more songs and members (see “Paid plans” below). Nothing costs you money unless you choose a paid plan, and only a band’s Owner can do that.</p>
        <p>We may add, change or remove features.</p>
      </Section>

      <Section title="Who can use it">
        <p>You must be at least 13 to use Practice Portal. You must be 18 or older to buy a paid plan. If you’re using it on behalf of a band, school or other group, you’re confirming you’re allowed to accept these terms for them.</p>
      </Section>

      <Section title="Your account">
        <p>You sign in with your Google account. Keep it secure: anything done while signed in as you is your responsibility. If you think someone else has used your account, tell us at {mail}.</p>
      </Section>

      <Section title="Bands and roles">
        <p>Each band has an Owner, and may have Managers, Contributors and Members. What you can do in a band depends on your role. The Owner and Managers decide who belongs to the band, what role they have, and whether the band is Public or Members only, and they can change or remove the band’s content. The Owner can hand ownership to another member.</p>
        <p>Invite links let anyone who has one join the band with the role it grants, unless it’s locked to one email address. Share them with care.</p>
        <p>A band’s guest link lets anyone who has it play the band’s songs and setlists, read-only and without an account, until the band resets or turns it off. Anyone you give it to can pass it on, so reset it if it reaches people it shouldn’t.</p>
      </Section>

      <Section title="Your content">
        <p>You keep ownership of everything you upload or write: audio, sheet music, lyrics, notes, setlists, images and the rest.</p>
        <p>So that we can run the site, you give us permission to store, copy, convert and display your content, and to make it available to the people your band shares it with. Converting includes things like transcoding audio and turning MuseScore files into MusicXML. This permission is worldwide and free of charge, and lasts only as long as we need it to provide the service. It ends when the content is deleted, apart from copies that briefly remain in backups and logs.</p>
        <p>Content added to a band is the band’s to manage: if you leave a band, what you added stays with it unless its Owner or Managers remove it.</p>
      </Section>

      <Section title="Paid plans">
        <p>Every band is on a plan. The plan belongs to the band, not to a person, and only the band’s Owner can choose, change or cancel it. Managers, Editors, Members and guests never pay. The help guide {plansGuide} explains all of this step by step.</p>

        <SubSection title="The Free plan">
          <p>A band on the Free plan can have up to 6 members, counting the Owner, and 5 songs. It needs no card and has no end date. It never turns into a paid plan on its own.</p>
          <p>Each account can have one band on the Free plan, called its Free Band Portal. Any other band you own needs a paid plan, or a free period from us, before anything new can be added to it: songs, uploads or members. Everyone in it can still play everything that’s already there. You can choose which of your bands is your Free Band Portal on its Plan &amp; billing page, at most once every 30 days.</p>
        </SubSection>

        <SubSection title="The Paid plan">
          <p>Our Paid plan is priced by hours of music: the total length of a band’s songs, however many stems each one has. The Owner chooses how many hours the plan has. The price includes a first hour, and each further hour costs more, at the rates on the band’s Plan &amp; billing page. A part of an hour of music counts as a whole one. Prices are in US dollars.</p>
          <p>The plan includes the whole band, up to 50 members as a fair-use limit; if your band needs more, email us. Guests never count as members. To keep storage fair, a band can keep up to about 2 GB of audio for each hour of music; if yours needs more, email us.</p>
          <p>A band can keep as much music as its plan’s hours. A band that has used them all keeps everything, but can’t add new songs until the Owner adds hours or songs are deleted. The Owner can instead let the plan grow automatically, up to a number of hours they choose.</p>
          <p>A free period we give a band may be on one of our sized plans, Starter, Standard or Pro, which hold a set amount of audio instead. The band keeps that plan’s limits until the free period ends.</p>
        </SubSection>

        <SubSection title="Who can buy one">
          <p>Only the band’s Owner can buy a plan, and you must be 18 or older to do it. For now, we only sell plans to customers with a billing address in the United States.</p>
          <p>Payments are handled by Stripe. You enter your card on Stripe’s own pages, and we never see or store your card details.</p>
        </SubSection>

        <SubSection title="Renewal and canceling">
          <p>A paid plan renews automatically, every month or every year, whichever you chose, until you cancel. The Paid plan is monthly. Each renewal is charged to the card on file at the start of the new period. Before you pay, Plan &amp; billing shows the price, how often the plan renews and how to cancel, and asks you to agree to it.</p>
          <p>On the Paid plan, each renewal charges for the hours on the plan that day. Hours the Owner adds during a month can be used right away and are charged from the next renewal; nothing extra is charged before then. If the plan grows automatically, each renewal charges for the whole hours of music the band keeps that day, never fewer than the plan’s hours, and when they go up we email the Owner the new monthly price before the renewal that charges it.</p>
          <p>We’ll email you a reminder before a yearly plan renews.</p>
          <p>You can cancel online at any time, without contacting us: open Plan &amp; billing and choose Manage billing. Canceling stops the next renewal. The plan stays on until the end of the time you’ve paid for (see “Refunds” for yearly plans), and then the band moves to the Free plan.</p>
        </SubSection>

        <SubSection title="Refunds">
          <ul className="list-disc pl-5 space-y-1">
            <li><span className="text-gray-100">Monthly plans</span> aren’t refunded. When you cancel, the plan runs to the end of the month you’ve paid for.</li>
            <li><span className="text-gray-100">Yearly plans.</span> When you cancel, the plan runs to the end of the current month of your plan year, then ends. We refund the whole months left, as a share of what you actually paid for the year, after any discount and including any tax you paid. For example, if you cancel during the 4th month, we refund 8 of the 12 months.</li>
            <li><span className="text-gray-100">Deleting a band.</span> Deleting a band ends its plan straight away. On a yearly plan, we refund its whole months left in the same way. On a monthly plan, there’s no refund.</li>
          </ul>
          <p>For anything else, such as a charge you think is a mistake, email {mail} and we’ll look at it case by case.</p>
        </SubSection>

        <SubSection title="If a payment fails">
          <p>If a renewal payment fails, the band keeps its plan for 14 days while you update your card in Manage billing. If it still hasn’t been paid by then, the plan ends and the band moves to the Free plan.</p>
        </SubSection>

        <SubSection title="When a plan ends">
          {LOCKED_SONGS_TERMS ? (
            <>
              <p>When a paid plan or a free period ends, the band moves to the Free plan, or, if you already have a Free Band Portal, it can’t add anything new until it has a plan. The band keeps all its songs, but only as many as its plan covers stay playable: on the Free plan, 5 songs. The same goes for lowering a plan’s hours below the music the band keeps.</p>
              <p>The Owner chooses which songs stay playable on the Plan &amp; billing page. If they don’t, the most recently edited songs that fit stay playable. The rest lock: nobody can play or change a locked song, but the Owner can delete it or download it, one song at a time. Paying for the songs again unlocks them right away.</p>
              <p>Songs lock one billing period after the plan ends or its hours go down, and everyone can play everything until then. This grace period is given once every 6 months, and only for music the band paid for. We’ll email the Owner when the band goes over, 7 days before the songs lock, and when they do. If a payment fails, or the band keeps more music than it paid for, there’s no grace period: the songs lock when the plan ends or at the next renewal.</p>
              <p>A song that stays locked for 12 months may be deleted, with its recordings. A band with no paid plan that nobody in the band has used for 12 months may be deleted, with everything in it, even if it fits the Free plan. Before either, we’ll email the Owner 60, 30 and 7 days ahead. Paying for the songs again, or choosing a plan, stops this; for a band, so does anyone in the band using it.</p>
            </>
          ) : (
            <>
              <p>When a paid plan or a free period ends, the band moves to the Free plan, or, if you already have a Free Band Portal, it can’t add anything new until it has a plan. Nothing is deleted, and everyone can still play everything. If the band holds more than the Free plan allows, it can’t add more until it’s back under the Free limits or has a plan.</p>
              <p>A band with no plan that holds more than the Free plan allows, and that nobody in the band has used for 12 months, may be deleted, with everything in it. We’ll email its Owner 60, 30 and 7 days before. Choosing a plan, getting the band under the Free limits, or anyone in the band using it stops this.</p>
            </>
          )}
        </SubSection>

        <SubSection title="Handing a band over">
          <p>If you hand a band to someone else, its plan stays with the band, but your card comes off it, and you won’t be charged for it again. The new Owner adds their own card in Manage billing before the next renewal.</p>
        </SubSection>

        <SubSection title="Price changes">
          <p>We may change our prices. If a change affects your plan, we’ll email the band’s Owner at least 30 days before it applies, and the new price starts from your first renewal after that. If you don’t want to pay it, you can cancel before then.</p>
        </SubSection>

        <SubSection title="Taxes">
          <p>Prices don’t include sales tax. Where sales tax applies, Stripe works it out from your billing address and adds it at checkout and to each renewal.</p>
        </SubSection>

        <SubSection title="Promotions and free periods">
          <p>We sometimes offer promotion codes and discounts, or give a band a paid plan free for a while, for example bands that were here before paid plans started. Each one ends on the date we give, or after the number of months we give.</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>After a discount ends, your plan renews at its normal price unless you cancel. We show that price before you agree, and email you before the first charge at the normal price.</li>
            <li>A free period needs no card and never turns into a paid plan by itself. When it ends, the band moves to the Free plan unless you’ve chosen a paid one.</li>
            <li>Only one promotion code can be used on a plan at a time.</li>
            <li>We can stop offering a code to new sign-ups at any time. If you’re already using it, it lasts as long as we said it would.</li>
          </ul>
        </SubSection>
      </Section>

      <Section title="Only upload what you have the rights to">
        <p>Bands often practice songs written and recorded by other people. Before you upload a recording, stems or sheet music, make sure you have the right to: your own work, something you have permission to use, or material whose license allows it. You’re responsible for what you upload.</p>
        <p>Public bands can be seen by anyone with the link, and today uploaded files can be opened by anyone who has their exact web address, even in Members-only bands (see the {privacy}). Don’t upload anything you couldn’t accept becoming public.</p>
      </Section>

      <Section title="Things you must not do">
        <ul className="list-disc pl-5 space-y-1">
          <li>Upload anything illegal, or that infringes someone else’s copyright, trademark, privacy or other rights.</li>
          <li>Harass, threaten or impersonate anyone.</li>
          <li>Upload malware, or anything meant to harm the site or the people using it.</li>
          <li>Try to get into bands, accounts or data you haven’t been given access to, or get around the site’s permissions.</li>
          <li>Overload the site, or scrape it with automated tools.</li>
          <li>Resell the service, or use it to host files for purposes that have nothing to do with practicing music.</li>
        </ul>
      </Section>

      <Section title="Copyright complaints">
        <p>If you believe something on Practice Portal infringes your copyright, email {mail} with:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>the work you believe is infringed;</li>
          <li>where it appears on Practice Portal, such as the band and song, or a link;</li>
          <li>your name and how to contact you;</li>
          <li>a statement that you believe in good faith the use isn’t authorized by you, your agent or the law;</li>
          <li>a statement that your notice is accurate and that, under penalty of perjury, you own the copyright or are authorized to act for the owner; and</li>
          <li>your physical or electronic signature.</li>
        </ul>
        <p>We’ll remove material when we receive a valid notice and let the person who uploaded it know. We’ll end the access of people who repeatedly infringe.</p>
      </Section>

      <Section title="Other services">
        <p>Songs can include YouTube videos, which play under YouTube’s own terms. Bands can link to other websites; we’re not responsible for what’s on them.</p>
      </Section>

      <Section title="Keep your own copies">
        <p>We work to keep the site running and your content safe, but we can’t promise it’ll always be available or that nothing will ever be lost. Practice Portal isn’t a backup, so keep the original files of anything that matters to you.</p>
      </Section>

      <Section title="Ending your use">
        <p>You can stop using Practice Portal at any time, leave any band (unless you’re its Owner, in which case hand ownership on first), or ask us to delete your account at {mail}. Deleting a band on a paid plan ends the plan (see “Refunds”).</p>
        <p>We may suspend or end your access, or remove content, if you break these terms, if we’re required to by law, or to protect the site or the people using it. Where it’s reasonable, we’ll tell you first and give you a chance to put things right.</p>
      </Section>

      <Section title="No warranty">
        <p>Practice Portal is provided “as is” and “as available”. To the fullest extent the law allows, we make no promises about it, including that it will be uninterrupted, error-free or fit for any particular purpose.</p>
      </Section>

      <Section title="Limits on liability">
        <p>To the fullest extent the law allows, Practice Portal won’t be liable for indirect, incidental, special, consequential or punitive damages, or for lost data, profits or revenue, arising from your use of the site. Our total liability for any claim relating to the site is limited to the greater of US$50 or the amount you paid us in the 12 months before the claim. Some places don’t allow these limits, so they may not all apply to you.</p>
      </Section>

      <Section title="If someone makes a claim about your content">
        <p>If someone brings a claim against Practice Portal because of content you uploaded or because you broke these terms, you agree to cover the reasonable costs of dealing with it, to the extent the law allows.</p>
      </Section>

      <Section title="Governing law">
        <p>These terms are governed by the laws of the State of Florida, United States, without regard to its conflict-of-law rules. Any dispute will be handled in the state or federal courts located in Florida, unless the law where you live gives you the right to bring it elsewhere.</p>
      </Section>

      <Section title="Changes to these terms">
        <p>We may update these terms. When we do, we’ll change the date at the top, and for significant changes we’ll also say so on the site. If a change affects a paid plan you’re paying for, we’ll also email the band’s Owner before it takes effect. If you keep using Practice Portal after a change takes effect, you’re agreeing to the updated terms.</p>
      </Section>

      <Section title="Privacy">
        <p>How we handle your information is covered by the {privacy}.</p>
      </Section>

      <Section title="Contact">
        <p>Questions, requests and copyright notices: {mail}.</p>
      </Section>
    </LegalPage>
  );
}
