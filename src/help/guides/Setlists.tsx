import { HelpSection } from '../HelpLayout';
import { Bullets, GuideLink, Note, Steps, Ui } from '../parts';

export default function Setlists() {
  return (
    <>
      <p>
        A setlist puts songs in order for a gig or a rehearsal. Everyone in the band can play through one; Owners,
        Managers and Contributors can make and change them (see{' '}
        <GuideLink slug="roles-and-permissions">Roles and permissions</GuideLink>).
      </p>

      <HelpSection title="Playing through a setlist">
        <p>
          Pick the setlist from the menu next to the song menu. Its first song loads, and <Ui>Previous</Ui> and{' '}
          <Ui>Next</Ui> step through the rest. The address shows which setlist and which song you’re on, so you can
          send a bandmate straight to song 5 of tonight’s set.
        </p>
      </HelpSection>

      <HelpSection title="Collections">
        <p>
          A collection is a group of songs in no particular order, like Christmas, Wedding or New songs to learn. Each
          collection is a tag on the band’s songs: tag a song “christmas” in <Ui>Edit song</Ui>, and it’s in the
          Christmas collection. A song can be in as many collections as you like.
        </p>
        <p>
          Collections are listed in the same menu as setlists, under <Ui>Collections</Ui>, with how many songs each
          has. Choosing one narrows the song menu to those songs, A to Z, and the address shows it, so you can send a
          bandmate straight to it. Owners, Managers and Contributors add songs to collections by tagging them.
        </p>
        <Note>
          When you build a setlist, the filter button can narrow the songs to a collection too: filter by its tag.
        </Note>
      </HelpSection>

      <HelpSection title="Making a setlist">
        <Steps>
          <li>
            Open the <Ui>Setlist</Ui> menu and choose <Ui>New setlist</Ui>. On a phone, tap the title above the songs to
            find it.
          </li>
          <li>
            Give it a <Ui>Setlist name</Ui>, like Friday Night Gig. Its link is made from the name, and you can change it.
          </li>
          <li>Click songs in the list to add them, then drag them into order.</li>
          <li>
            <Ui>+ Add set heading</Ui> splits the list into sets (Set 1, Set 2…). Rename and drag headings like songs.
            Each set shows how long it runs.
          </li>
          <li>Save. You need a name and at least one song.</li>
        </Steps>
      </HelpSection>

      <HelpSection title="Finding the right song">
        <Bullets>
          <li>
            <Ui>Set length</Ui>: enter how long you’re playing (hours, minutes and seconds), and the setlist shows how much
            time is left, or how far over you are.
          </li>
          <li>
            The filter button sorts songs by title, length or key, and filters them by key, tag or length, including{' '}
            <Ui>Fits remaining</Ui> to show only songs that fit the time you have left.
          </li>
          <li>
            <Ui>Allow duplicates</Ui> decides whether a song can appear twice, like a closer you reprise as an encore.
          </li>
          <li>
            The <Ui>Camelot wheel</Ui> (on larger screens) helps with keys. Pick the key you’re coming from and how you
            want to move, from <Ui>Seamless</Ui> to <Ui>Energy boost</Ui>, and songs in keys that fit are highlighted.
          </li>
        </Bullets>
        <Note>
          A song’s length comes from its audio. Its key and tags come from whoever added it; fill them in with{' '}
          <Ui>Edit song</Ui> so the filters and the wheel can use them.
        </Note>
      </HelpSection>

      <HelpSection title="Changing setlists">
        <Bullets>
          <li>With a setlist open, <Ui>Setlist</Ui> → <Ui>Edit setlist</Ui> changes it.</li>
          <li><Ui>Duplicate setlist</Ui> starts a new one from it. Give the copy a different name.</li>
          <li><Ui>Setlist</Ui> → <Ui>Manage setlists</Ui> lists every setlist with how long it runs, and lets you edit, share or delete any of them.</li>
          <li>
            <Ui>Delete setlist…</Ui> asks you to type “delete” and its name first. It can’t be undone, but the songs in it aren’t touched.
          </li>
          <li>
            <Ui>Nav links</Ui> are links everyone finds in the <Ui>Setlist</Ui> menu while the setlist is open, like the venue’s address or
            a shared chart folder.
          </li>
        </Bullets>
      </HelpSection>

      <HelpSection title="Sharing a setlist with a sub">
        <p>
          A sub can play along without an account using the band’s guest link. To send them straight to a setlist:
        </p>
        <Steps>
          <li>
            Make sure the guest link is on: <Ui>Band</Ui> → <Ui>Members &amp; sharing</Ui> → <Ui>Turn on guest link</Ui>.
          </li>
          <li>Open the setlist, then <Ui>Setlist</Ui> → <Ui>Copy guest link</Ui>.</li>
          <li>Send them the link. It opens on that setlist.</li>
        </Steps>
        <p>Owners and Managers can do this. Turning the guest link off, or resetting it, stops every copy of it working.</p>
      </HelpSection>
    </>
  );
}
