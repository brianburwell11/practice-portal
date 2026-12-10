import { Link } from 'react-router-dom';
import { HelpSection } from '../HelpLayout';
import { Bullets, GuideLink, Note, Steps, Ui } from '../parts';

const SUPPORT = 'support@practiceportal.app';

/**
 * What a band pays on the Band plan, by hours of music. Rates follow
 * server/core/billing/usage.ts and the Stripe Price `band_hours_monthly`;
 * change this table when they change.
 */
const EXAMPLES: { songs: string; hours: string; monthly: string }[] = [
  { songs: 'Up to 12 songs', hours: 'Up to 1 hour', monthly: '$5.99' },
  { songs: 'About 24 songs', hours: '2 hours', monthly: '$8.98' },
  { songs: 'About 36 songs', hours: '3 hours', monthly: '$11.97' },
  { songs: 'About 48 songs', hours: '4 hours', monthly: '$14.96' },
  { songs: 'About 60 songs', hours: '5 hours', monthly: '$16.95' },
  { songs: 'About 120 songs', hours: '10 hours', monthly: '$26.90' },
];

function PriceTable() {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-800">
      <table className="w-full text-sm border-collapse">
        <caption className="sr-only">What the Band plan costs a month, by hours of music</caption>
        <thead>
          <tr className="bg-gray-900 text-left text-gray-200">
            <th scope="col" className="px-3 py-2 font-semibold">Music the band keeps</th>
            <th scope="col" className="px-3 py-2 font-semibold">5-minute songs</th>
            <th scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">A month</th>
          </tr>
        </thead>
        <tbody>
          {EXAMPLES.map((e) => (
            <tr key={e.hours} className="border-t border-gray-800">
              <th scope="row" className="px-3 py-2 text-left font-medium text-gray-100">{e.hours}</th>
              <td className="px-3 py-2 text-gray-300">{e.songs}</td>
              <td className="px-3 py-2 text-gray-300 tabular-nums">{e.monthly}</td>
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
          The <span className="text-gray-100">Band plan</span> is priced by the hours of music your band keeps: the total
          length of its songs. It’s $5.99 a month for up to 1 hour, then $2.99 for each extra hour up to 4 hours, and
          $1.99 for each hour after that. Part of an hour counts as a whole one.
        </p>
        <PriceTable />
        <Bullets>
          <li>
            <span className="text-gray-100">Stems don’t cost extra.</span> A 5-minute song is 5 minutes whether it has 2
            stems or 32.
          </li>
          <li>
            <span className="text-gray-100">Your whole band is included</span>, up to 50 members as a fair-use limit. If
            your band needs more, email us. Guests never count.
          </li>
          <li>
            Each month is charged at the start, for the hours your band keeps that day. Adding songs during the month
            costs nothing extra until the next renewal, and deleting songs lowers it. We email you when your price goes
            up.
          </li>
          <li>
            Want to cap it? Set a <Ui>limit on hours</Ui> in Plan &amp; Billing. At the limit, nothing is deleted; the
            band just can’t add new songs until you raise it.
          </li>
          <li>
            Prices are in US dollars, plus sales tax where it applies. Plan &amp; Billing always shows the current
            prices and what your band would pay.
          </li>
        </Bullets>
      </HelpSection>

      <HelpSection title="One Free band per account">
        <p>
          Each account can have one band on the Free plan, called your <Ui>Free Band Portal</Ui>. If you own other
          bands, they need a paid plan before anything new can be added to them: songs, uploads or members. Everyone in
          them can still play everything that’s already there, and nothing is deleted.
        </p>
        <p>
          To make a different band your Free Band Portal, open that band’s Plan &amp; Billing page and choose{' '}
          <Ui>Make this my Free Band Portal instead</Ui>. Your old Free band then needs a plan. You can move it once
          every 30 days.
        </p>
      </HelpSection>

      <HelpSection title="Choosing a plan">
        <Steps>
          <li>Open the <Ui>Band</Ui> menu and choose <Ui>Plan &amp; Billing</Ui>. Only the Owner sees it.</li>
          <li>Check the price for the music your band keeps now.</li>
          <li>
            Read the sentence that says what you’ll pay and when it renews, and tick it. Tick that you’re 18 or older.
            Only adults can buy a plan.
          </li>
          <li>
            Click <Ui>Continue to payment</Ui>. You enter your card on Stripe’s own checkout page; we never see it.
            For now, plans are only sold with a billing address in the United States.
          </li>
          <li>When you’re done, you come back to Plan &amp; Billing, and the new plan applies straight away.</li>
        </Steps>
        <p>
          Your plan renews automatically every month until you cancel. The band’s name is on each
          invoice and receipt, so if you pay for more than one band you can tell them apart.
        </p>
      </HelpSection>

      <HelpSection title="Promotion codes">
        <Bullets>
          <li>A link with a code in it applies the code for you when it opens Plan &amp; Billing.</li>
          <li>If you have a code without a link, choose <Ui>Have a code?</Ui> on Plan &amp; Billing, or type it at checkout.</li>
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
          On Plan &amp; Billing, choose <Ui>Manage billing</Ui>. It opens Stripe’s billing page for your band, where
          you can:
        </p>
        <Bullets>
          <li>update your card, or see and download invoices;</li>
          <li>cancel. You don’t need to contact us, and there’s nothing to fill in.</li>
        </Bullets>
        <p>
          There’s nothing to switch between: the Band plan follows the music your band keeps. The limit on hours is
          set on Plan &amp; Billing itself.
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
          Plan &amp; Billing tells you, and Stripe emails you. Update your card in <Ui>Manage billing</Ui>. The band keeps
          its plan for 14 days while you sort it out; after that, it moves to the Free plan.
        </p>
      </HelpSection>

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

      <HelpSection title="Handing the band to someone else">
        <p>
          The plan stays with the band, but your card comes off it, and you won’t be charged for it again. The new Owner
          adds their card in <Ui>Manage billing</Ui> before the next renewal. If they already have a Free Band Portal, a
          band arriving with no plan will need one before anything new can be added. Members &amp; Sharing tells you
          both of this before you confirm.
        </p>
      </HelpSection>

      <HelpSection title="Bands from before paid plans">
        <p>
          Bands that were on Practice Portal when paid plans started get 6 months free on Standard, a plan that holds
          about 4 hours of music, with no card.
          Plan &amp; Billing shows when the free months end, and we email you 14 days and 3 days before. After that, the
          band moves to the Free plan and keeps everything. If you own more than one, choose which one is your Free Band
          Portal; the others need a plan to add anything new.
        </p>
      </HelpSection>

      <p className="text-sm text-gray-500">
        The full rules are in the <Link to="/legal/terms" className="text-blue-400 hover:text-blue-300">Terms of Service</Link>.
        For roles and who can do what, see <GuideLink slug="roles-and-permissions">Roles and permissions</GuideLink>.
      </p>
    </>
  );
}
