import { HelpSection } from '../HelpLayout';
import { Bullets, GuideLink, Key, Note, Steps, Ui } from '../parts';

export default function PracticingASong() {
  return (
    <>
      <p>
        Everything you need to work through a song: playing it, looping the hard part, slowing it down and jumping
        around. For turning parts up and down, see <GuideLink slug="using-the-mixer">Using the mixer</GuideLink>.
      </p>

      <HelpSection title="Picking a song">
        <p>
          Choose a song from the menu at the top of the band’s page. The menu beside it switches between{' '}
          <Ui>All songs</Ui>, a setlist and a collection (see{' '}
          <GuideLink slug="setlists">Setlists and collections</GuideLink>). In a setlist, <Ui>Previous</Ui> and{' '}
          <Ui>Next</Ui> step through its songs in order.
        </p>
        <p>
          On a phone, the songs are a list: tap one to play it. The player stays at the bottom of the screen with{' '}
          <Ui>Previous</Ui> and <Ui>Next</Ui> either side of play. Tap the title at the top to switch setlists, and the
          menu button for your other bands, songs kept offline and your account. While the lyrics or chords are showing, tap{' '}
          <Ui>Songs</Ui> at the top, or the song’s title in the player, to choose another song or setlist.
        </p>
        <p>
          The address in your browser always points at what you’re playing, so you can copy it and send it to a
          bandmate. Your browser’s back and forward buttons move between songs.
        </p>
      </HelpSection>

      <HelpSection title="Playing">
        <Bullets>
          <li>
            Play and pause with the ▶ button or <Key>Space</Key>. ■ stops and goes back to the start. On a phone, there’s
            no stop button: press and hold play instead.
          </li>
          <li>Click anywhere on the waveform to jump there.</li>
          <li>
            While a song loads, a bar shows how many of its parts are ready. It plays once they’re all in.
          </li>
        </Bullets>
        <Note>
          No sound on an iPhone or iPad? Check that the silent switch is off. See the{' '}
          <GuideLink slug="faq">FAQ</GuideLink> for more.
        </Note>
      </HelpSection>

      <HelpSection title="Looping a section">
        <p>
          The quickest way: drag across the part you want on the waveform. On a phone or tablet, press and hold on the
          waveform for a moment, then drag. The ends snap to nearby sections and bar lines, and more gently to beats
          if the song’s timing is marked. To put an end between beats, zoom in, or hold <Key>Alt</Key> (<Key>Option</Key>
          on a Mac) while you drag. The loop turns on, and playback jumps to its start if it was somewhere else. <Key>Esc</Key> cancels a drag partway through.
        </p>
        <p>The loop button (↻) works in steps:</p>
        <Steps>
          <li>Click it where the loop should start.</li>
          <li>Click it again where the loop should end. The loop turns on.</li>
          <li>After that, each click turns the loop off and on again.</li>
        </Steps>
        <p>
          To clear the loop, press and hold the button, or <Key>Shift</Key>+click it. You can also drag the loop’s ends
          on the waveform to fine-tune them. The keyboard does the same: <Key>[</Key> sets the start, <Key>]</Key> the end,{' '}
          <Key>\</Key> or <Key>c</Key> turns it on and off, and <Key>Shift</Key>+<Key>\</Key> clears it.
        </p>
      </HelpSection>

      <HelpSection title="Slowing it down">
        <p>
          The speed slider, marked with a metronome, goes from 25% to 150% in steps of 5%. The pitch stays the same, so a slowed-down
          song is still in the right key. Double-click the slider to go back to 100%, or click the percentage to type
          one. The slider marked with a speaker, just above it, sets the overall volume the same way.
        </p>
        <p>
          On a phone, tap the metronome button. The slider moves in steps of 5%, and <Ui>−</Ui> and <Ui>+</Ui> change it
          by 1%. The button stays lit while the song isn’t at full speed. The overall volume is at the top of the mixer.
        </p>
        <p>Speed starts at 100% each time you open a song.</p>
      </HelpSection>

      <HelpSection title="My passages">
        <p>
          Save the passages of a song you’re working on, with the speed you can play each one at, and come back to them
          later. Your passages are yours alone: nobody else in the band sees them. The star is how you save and find
          them.
        </p>
        <Bullets>
          <li>
            Set a loop, then click the star beside <Ui>My passages</Ui>, below <Ui>Jump to section</Ui>. Give the
            passage a name, or keep the one it suggests (the section and measures it covers), and press{' '}
            <Key>Enter</Key> or choose <Ui>Save</Ui>. It keeps the speed you’re playing at.
          </li>
          <li>
            The star fills in when the loop is saved. Click a filled star (beside My passages, or in the list) to unsave
            the passage; <Ui>Undo</Ui> shows for a few seconds.
          </li>
          <li>
            Open <Ui>My passages</Ui> and click a passage to loop it from the start, at its speed. The one playing is
            outlined in yellow, like the loop.
          </li>
          <li>
            As you get faster, move the speed slider up and choose <Ui>Save 90%</Ui> (or whatever you’re at) on the
            passage that’s playing. When the song’s timing is marked, the speed shows in BPM too.
          </li>
          <li>
            The <Ui>⋮</Ui> button beside a passage has <Ui>Rename</Ui>, <Ui>Edit</Ui> and <Ui>Remove</Ui>. Edit puts
            the passage on the loop: drag the loop’s ends on the waveform, or use the arrows to move each end a beat at
            a time. The arrows also change its speed by 5%. Choose <Ui>Save</Ui> when it’s right, or <Ui>Cancel</Ui> to
            put it back.
          </li>
        </Bullets>
        <p>
          On a phone, tap the bookmark button and choose <Ui>My passages</Ui>. Tap the star there to save the loop as a
          passage, or tap the filled star to unsave it (with <Ui>Undo</Ui>). The sheet opens on whichever tab you used
          last. While you edit a passage, you can close the sheet to drag the loop on the waveform; the edit is still
          open when you come back. Saving needs a connection; offline, you can still play your passages.
        </p>
      </HelpSection>

      <HelpSection title="Jumping to a spot">
        <Bullets>
          <li>
            <Ui>By time:</Ui> click the time display, type the minutes and seconds as digits (130 for 1:30), and press{' '}
            <Key>Enter</Key>.
          </li>
          <li>
            <Ui>By measure:</Ui> if the song has its timing marked, the measure and beat numbers show next to the
            time. Click either one and type where to go.
          </li>
          <li>
            <Ui>By section:</Ui> choose from <Ui>Jump to section</Ui>.
          </li>
        </Bullets>
        <p>
          On a phone, tap the bookmark button. Choose a section from the list, or type a time or measure and tap{' '}
          <Ui>Go</Ui>. If the song is playing, it carries on from the new spot.
        </p>
      </HelpSection>

      <HelpSection title="The waveform">
        <Bullets>
          <li>
            Zoom in and out with <Key>Ctrl</Key> or <Key>⌘</Key> and your scroll wheel, or pinch on a trackpad or
            phone. Phones also have zoom buttons and a strip showing the whole song.
          </li>
          <li>
            When you’re zoomed in, a strip under the waveform shows the whole song, with a box around the part in view.
            Drag the box to move along, or click the strip to jump there.
          </li>
          <li>
            <Key>Shift</Key> and scroll moves left and right. On a computer, <Key>Alt</Key>+drag (<Key>Option</Key> on a
            Mac) moves the view too, since a plain drag sets a loop. On a phone, drag with one finger.
          </li>
          <li>
            The view follows the playhead as the song plays. Moving the view yourself stops that; press{' '}
            <Key>`</Key> to turn following back on.
          </li>
          <li>Yellow dots along the bottom are notes. Click one to jump to it.</li>
        </Bullets>
      </HelpSection>

      <HelpSection title="Sheet music">
        <p>If a song has sheet music, it scrolls along with the song on a computer. On a phone, the notes button
          in the player opens it full screen, with the player docked below. The <Ui>⋯</Ui> button at the top holds the
          layout, zoom, transpose, dark pages and parts.</p>
        <Bullets>
          <li>Click a measure to jump there.</li>
          <li>
            <Ui>parts</Ui> picks which instruments to show. Tick the ones you want and click <Ui>apply</Ui>. At least
            one has to stay.
          </li>
          <li>
            The gear button sets how it scrolls, the spacing, whether the playhead shows, and the zoom (60% to 150%).
          </li>
          <li>
            <Ui>Transpose</Ui>, in the gear menu and in full screen, moves all the parts up or down by half steps, up
            to an octave. Click the number to go back to as written. Only the sheet music changes, not the audio, and
            each song opens as written.
          </li>
          <li>If you scroll the music yourself, it stops following until the song catches up.</li>
        </Bullets>
        <p>Your choice of parts and these settings are remembered on this device.</p>
      </HelpSection>

      <HelpSection title="Lyrics, chords and videos">
        <Bullets>
          <li>
            Lyrics scroll in time with the song. Click a line to jump there. On a phone, the lyrics
            button shows them in place of the song list, and tapping it again brings the list back. Your phone remembers
            which you chose. Drag the lyrics up or down to look
            ahead or back; they pick up again when the song reaches that line, or when you pause.
          </li>
          <li>
            If a song has chords, they scroll in from the right just above the lyrics, and each one takes over as it
            sounds. On a computer the current chord lines up with the current lyric. Click a chord to play from there, or hold <Key>Shift</Key> and scroll to look further ahead or back;
            the gear sets how far ahead you see. Section names run along the top of the chords, and
            clicking one plays from that section. On a phone the chords button, next to the lyrics
            button, shows them with the whole chart below, or above the lyrics if those are on too.
          </li>
          <li>
            The expand button at the top right of the chords opens the whole song as a chart, full screen: a row per
            section, four bars to a row, with the bar that’s playing lit. Click a bar to play from it. Repeated sections
            are written once, with repeat signs, endings and how many times they’re played; turn off{' '}
            <Ui>Fold repeats</Ui> to see every bar as played. If the song has
            lyrics, <Ui>Lyrics</Ui> shows the chords over the words instead, with instrumental parts as rows of bars.
            Lyrics are timed by line, not word, so a chord’s place in a line is a close guess. It keeps what’s playing in view; scroll away and a <Ui>Follow</Ui> button brings
            you back. <Ui>−</Ui> and <Ui>+</Ui> zoom it, which also
            sets the printed size. <Ui>Export</Ui> → <Ui>Print or save as PDF</Ui> prints what’s shown. <Ui>Export</Ui> → <Ui>iReal Pro</Ui> sends the chart to the iReal Pro app: pick a style
            and key, then open it there, or <Ui>Share</Ui> a web link to send to the band. Tapping that link opens a page
            with a button that opens the chart in iReal Pro. Any chord
            iReal Pro has no name for is simplified, and the panel lists them. <Key>Esc</Key> closes it.
          </li>
          <li>
            Some songs have a YouTube video. It plays in a small window that stays in sync with the song, and starts
            muted. Drag the window by its top bar wherever you like, and drag any corner to resize it. It keeps that
            size for every song.
          </li>
        </Bullets>
      </HelpSection>

      <HelpSection title="Making room">
        <p>
          Sheet music, the mixer, lyrics, chords, notes and videos each have a minimize button. On a computer, minimized
          panels wait in a strip at the bottom; click one to bring it back.
        </p>
      </HelpSection>
    </>
  );
}
