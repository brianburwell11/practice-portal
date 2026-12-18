import { Link } from 'react-router-dom';
import { LOCKED_SONGS_TERMS } from '../../config/legal';
import { HelpSection } from '../HelpLayout';
import { Bullets, GuideLink, Note, Steps, Ui } from '../parts';

const SUPPORT = 'support@practiceportal.app';

/**
 * What a band pays on its paid plan, by hours of music. Rates follow
 * server/core/billing/usage.ts and the Stripe Price `band_hours_monthly`;
 * change this table when they change.
 */
const EXAMPLES: { hours: string; monthly: string }[] = [
  { hours: 'Up to 1 hour', monthly: '$5.99' },
  { hours: '2 hours', monthly: '$8.98' },
  { hours: '3 hours', monthly: '$11.97' },
  { hours: '4 hours', monthly: '$14.96' },
  { hours: '5 hours', monthly: '$16.95' },
  { hours: '10 hours', monthly: '$26.90' },
];

function PriceTable() {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-800">
      <table className="w-full text-sm border-collapse">
        <caption className="sr-only">What the paid plan costs a month, by hours of music</caption>
        <thead>
          <tr className="bg-gray-900 text-left text-gray-200">
            <th scope="col" className="px-3 py-2 font-semibold">Music the band keeps</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold whitespace-nowrap">A month</th>
          </tr>
        </thead>
        <tbody>
          {EXAMPLES.map((e) => (
            <tr key={e.hours} className="border-t border-gray-800">
              <th scope="row" className="px-3 py-2 text-left font-medium text-gray-100">{e.hours}</th>
              <td className="px-3 py-2 text-right text-gray-300 tabular-nums">{e.monthly}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PlansAndBilling() {
  return (
    <>
      <p>
        Every band is on a plan. The band’s <Ui>Owner</Ui> chooses it and pays for it. Managers, Editors, Members and
        guests never pay, and never see card details. This guide is for Owners.
      </p>

      <HelpSection title="The plans">
        <p>
          <span className="text-gray-100">Free</span> holds 5 songs and 6 members, counting the Owner. It needs no card
          and never ends.
        </p>
        <p>
          The <span className="text-gray-100">Paid plan</span> is priced by hours of music: the total length of your
          band’s songs. You choose how many hours to start with. It’s $5.99 a month for 1 hour, then $2.99 for each
          additional hour up to 4 hours, and $1.99 for each hour after that. Part of an hour counts as a whole one.
        </p>
        <PriceTable />
        <Bullets>
          <li><span className="text-gray-100">Stems don’t cost extra.</span> Only the length of each song counts.</li>
          <li>
            <span className="text-gray-100">Your whole band is included</span>, up to 50 members as a fair-use limit. If
            your band needs more, email us. Guests never count.
          </li>
          <li>
            Each month is charged at the start, for the hours on your plan that day. Your price never changes unless you
            change it.
          </li>
          <li>
            When the band fills its hours, nothing is deleted; new songs just wait until there’s room. We email you when
            the band is close. Members who try to add a song can ask you for more hours, and we email you who asked.
          </li>
          <li>
            Add hours any time in <Ui>Hours</Ui> on Plan &amp; billing. They can be used right away and are charged from
            your next renewal. You can also remove hours you don’t need, down to the music the band keeps.
          </li>
          <li>
            Rather not think about it? Turn on <Ui>Grow automatically</Ui> and choose how far. The plan then adds hours as
            the band needs them, up to that number, and each renewal charges for the hours the band keeps that day, never
            fewer than your plan’s. We email you when it grows.
          </li>
          <li>
            Prices are in US dollars, plus sales tax where it applies. Plan &amp; billing always shows the current
            prices and what your band would pay.
          </li>
        </Bullets>
      </HelpSection>

      <HelpSection title="One Free band per account">
        <p>
          Each account can have one band on the Free plan, called your <Ui>Free Band Portal</Ui>. If you own other
          bands, they need a paid plan before anything new can be added to them: songs, uploads or members.
          {LOCKED_SONGS_TERMS
            ? ' Songs past what the Free plan covers lock, as when a plan ends (below).'
            : ' Everyone in them can still play everything that’s already there, and nothing is deleted.'}
        </p>
        <p>
          To make a different band your Free Band Portal, open that band’s Plan &amp; billing page and choose{' '}
          <Ui>Make this my Free Band Portal instead</Ui>. Your old Free band then needs a plan. You can move it once
          every 30 days.
        </p>
      </HelpSection>

      <HelpSection title="Choosing a plan">
        <Steps>
          <li>Open the <Ui>Band</Ui> menu (on a phone, the menu button) and choose <Ui>Plan &amp; billing</Ui>. Only the Owner sees it.</li>
          <li>Check the price for the music your band keeps now.</li>
          <li>
            Read the sentence that says what you’ll pay and when it renews, and tick it. Tick that you’re 18 or older.
            Only adults can buy a plan.
          </li>
          <li>
            Click the <Ui>Upgrade</Ui> button, which shows your monthly price. You enter your card on Stripe’s own checkout page; we never see it.
            For now, plans are only sold with a billing address in the United States.
          </li>
          <li>When you’re done, you come back to Plan &amp; billing, and the new plan applies straight away.</li>
        </Steps>
        <p>
          Your plan renews automatically every month until you cancel. The band’s name is on each
          invoice and receipt, so if you pay for more than one band you can tell them apart.
        </p>
      </HelpSection>

      <HelpSection title="Promotion codes">
        <Bullets>
          <li>A link with a code in it applies the code for you when it opens Plan &amp; billing.</li>
          <li>If you have a code without a link, choose <Ui>Have a code?</Ui> on Plan &amp; billing, or type it at checkout.</li>
          <li>If you already have a plan, add a code in <Ui>Manage billing</Ui>.</li>
          <li>
            One code per plan. Each deal ends on the date it gives, and then the plan renews at its normal price. Plan
            &amp; Billing shows that price before you agree, and we email you before the first charge at the normal
            price.
          </li>
        </Bullets>
      </HelpSection>

      <HelpSection title="Changing or canceling your plan">
        <p>
          On Plan &amp; billing, choose <Ui>Manage billing</Ui>. It opens Stripe’s billing page for your band, where
          you can:
        </p>
        <Bullets>
          <li>update your card, or see and download invoices;</li>
          <li>cancel. You don’t need to contact us, and there’s nothing to fill in.</li>
        </Bullets>
        <p>
          There’s nothing to switch between: there’s one plan, sized in hours. Hours, and growing automatically, are
          set on Plan &amp; billing itself.
        </p>
      </HelpSection>

      <HelpSection title="Refunds">
        <Bullets>
          <li>
            <span className="text-gray-100">Months already paid</span> aren’t refunded. When you cancel, the plan runs to
            the end of the month you’ve paid for.
          </li>
          <li>
            <span className="text-gray-100">Deleting a band</span> ends its plan straight away, with no refund for the
            rest of the month.
          </li>
          <li>
            Anything else, like a charge you think is a mistake: email{' '}
            <a href={`mailto:${SUPPORT}`} className="text-blue-400 hover:text-blue-300">{SUPPORT}</a>.
          </li>
        </Bullets>
      </HelpSection>

      <HelpSection title="If a payment fails">
        <p>
          Plan &amp; billing tells you, and Stripe emails you. Update your card in <Ui>Manage billing</Ui>. The band keeps
          its plan for 14 days while you sort it out; after that, it moves to the Free plan.
        </p>
      </HelpSection>

      {LOCKED_SONGS_TERMS ? (
        <HelpSection title="When a plan ends, or its hours go down">
          <p>
            The band moves to the Free plan, or, if you already have a Free Band Portal, it needs a plan before anything
            new can be added. The band keeps all its songs, but only as many as its plan covers stay playable: the hours
            it pays for, or 5 songs on the Free plan.
          </p>
          <Bullets>
            <li>
              Everyone can still play everything for one more billing period after you cancel or lower your hours.
              If a payment fails, there’s no extra period.
            </li>
            <li>
              Choose which songs stay playable on <Ui>Plan &amp; billing</Ui>. If you don’t, the most recently edited
              songs that fit stay playable. You can change your choice once every 30 days after the songs lock.
            </li>
            <li>
              The rest lock. Nobody can play or change a locked song. The Owner can delete it, or download it from{' '}
              <Ui>Plan &amp; billing</Ui>, one song at a time. Adding hours or choosing a plan unlocks songs right away.
            </li>
            <li>We email the Owner when the band goes over, 7 days before songs lock, and when they do.</li>
          </Bullets>
          <Note>
            A song locked for 12 months is deleted, and so is a band with no paid plan that nobody in the band has used
            for 12 months, even if it fits the Free plan. We email the Owner 60, 30 and 7 days before either. Paying for
            the songs or choosing a plan stops this; for a band, so does anyone in it using it.
          </Note>
        </HelpSection>
      ) : (
        <HelpSection title="When a plan ends">
          <p>
            The band moves to the Free plan, or, if you already have a Free Band Portal, it needs a plan before anything
            new can be added. Either way:
          </p>
          <Bullets>
            <li>Nothing is deleted, and everyone can still play every song and setlist.</li>
            <li>
              If the band holds more than the Free plan allows (5 songs, 6 members), it can’t add more until it’s back
              under those limits or has a plan.
            </li>
          </Bullets>
          <Note>
            A band with no plan that holds more than the Free plan allows, and that nobody in the band has used for 12
            months, is deleted. We email the Owner 60, 30 and 7 days before. Choosing a plan, getting under the Free
            limits, or anyone in the band using it stops this.
          </Note>
        </HelpSection>
      )}

      <HelpSection title="Handing the band to someone else">
        <p>
          The plan stays with the band, but your card comes off it, and you won’t be charged for it again. The new Owner
          adds their card in <Ui>Manage billing</Ui> before the next renewal. If they already have a Free Band Portal, a
          band arriving with no plan will need one before anything new can be added. Members &amp; sharing tells you
          both of this before you confirm.
        </p>
      </HelpSection>

      <HelpSection title="Bands from before paid plans">
        <p>
          Bands that were on Practice Portal when paid plans started get 6 months free on Standard, a plan that holds
          about 4 hours of music, with no card.
          Plan &amp; billing shows when the free months end, and we email you 14 days and 3 days before. After that, the
          band moves to the Free plan{LOCKED_SONGS_TERMS ? ', as when any plan ends (above)' : ' and keeps everything'}.
          If you own more than one, choose which one is your Free Band Portal; the others need a plan to add anything new.
        </p>
      </HelpSection>

      <p className="text-sm text-gray-400">
        The full rules are in the <Link to="/legal/terms" className="text-blue-400 hover:text-blue-300">Terms of Service</Link>.
        For roles and who can do what, see <GuideLink slug="roles-and-permissions">Roles and permissions</GuideLink>.
      </p>
    </>
  );
}
