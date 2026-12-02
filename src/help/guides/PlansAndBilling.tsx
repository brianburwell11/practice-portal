import { Link } from 'react-router-dom';
import { HelpSection } from '../HelpLayout';
import { Bullets, GuideLink, Note, Steps, Ui } from '../parts';

const SUPPORT = 'support@practiceportal.app';

/**
 * The plans as sold at launch. Limits follow server/core/billing/tiers.ts
 * (shown as hours and songs, never GB); prices follow the Stripe Prices.
 * Change this table when either changes.
 */
const PLANS: { name: string; holds: string; members: string; monthly: string; yearly: string }[] = [
  { name: 'Free', holds: '5 songs', members: '6, counting the Owner', monthly: '$0', yearly: '' },
  { name: 'Starter', holds: 'About 1.5 hours of audio, around 18 songs', members: 'Your whole band', monthly: '$8.99', yearly: '$89.90' },
  { name: 'Standard', holds: 'About 4 hours of audio, around 48 songs', members: 'Your whole band', monthly: '$14.99', yearly: '$149.90' },
  { name: 'Pro', holds: 'About 6 hours of audio, around 72 songs', members: 'Your whole band', monthly: '$26.99', yearly: '$269.90' },
];

function PlanTable() {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-800">
      <table className="w-full text-sm border-collapse">
        <caption className="sr-only">The plans, what each holds, and their prices</caption>
        <thead>
          <tr className="bg-gray-900 text-left text-gray-200">
            <th scope="col" className="px-3 py-2 font-semibold">Plan</th>
            <th scope="col" className="px-3 py-2 font-semibold">Holds</th>
            <th scope="col" className="px-3 py-2 font-semibold">Members</th>
            <th scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">Price</th>
          </tr>
        </thead>
        <tbody>
          {PLANS.map((p) => (
            <tr key={p.name} className="border-t border-gray-800 align-top">
              <th scope="row" className="px-3 py-2 text-left font-medium text-gray-100">{p.name}</th>
              <td className="px-3 py-2 text-gray-300 min-w-[10rem]">{p.holds}</td>
              <td className="px-3 py-2 text-gray-300">{p.members}</td>
              <td className="px-3 py-2 text-gray-300 whitespace-nowrap">
                {p.yearly ? <>{p.monthly} a month<br />or {p.yearly} a year</> : p.monthly}
              </td>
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
        <PlanTable />
        <Bullets>
          <li>
            Song counts are for 5-minute songs with 12 parts on Starter, 16 on Standard and 32 on Pro. Songs with fewer
            parts take less room, and stereo parts take twice as much. Plan &amp; Billing shows how much of your plan
            you’ve used.
          </li>
          <li>
            <span className="text-gray-100">Your whole band is included on every paid plan</span>, up to 50 members as a
            fair-use limit. If your band needs more, email us. Guests never count.
          </li>
          <li>Yearly plans cost the same as 10 months, so you get 2 months free.</li>
          <li>
            Prices are in US dollars, plus sales tax where it applies. Plan &amp; Billing always shows the current
            prices.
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
          <li>Pick <Ui>Monthly</Ui> or <Ui>Yearly</Ui>, then the plan you want.</li>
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
          Your plan renews automatically, every month or every year, until you cancel. The band’s name is on each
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
          <li>
            switch plans, or between monthly and yearly. A bigger plan starts right away, and you pay the difference
            for the rest of the period. A smaller plan, or yearly to monthly, starts when the current period ends;</li>
          <li>cancel. You don’t need to contact us, and there’s nothing to fill in.</li>
        </Bullets>
        <p>
          If your band holds more than a smaller plan allows, it keeps everything, but can’t add more until it’s under
          the new plan’s limits.
        </p>
      </HelpSection>

      <HelpSection title="Refunds">
        <Bullets>
          <li>
            <span className="text-gray-100">Monthly plans</span> aren’t refunded. When you cancel, the plan runs to the
            end of the month you’ve paid for.
          </li>
          <li>
            <span className="text-gray-100">Yearly plans.</span> When you cancel, the plan runs to the end of the current
            month of your plan year, then ends, and we refund the whole months left, as a share of what you paid. Cancel
            during the 4th month, and 8 of the 12 months come back.
          </li>
          <li>
            <span className="text-gray-100">Deleting a band</span> ends its plan straight away. On a yearly plan, its
            whole months left are refunded the same way. On a monthly plan, there’s no refund.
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
          Bands that were on Practice Portal when paid plans started get 6 months on Standard for free, with no card.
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
