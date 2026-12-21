import { HelpSection } from '../HelpLayout';
import { Bullets, GuideLink, Key, Note, Steps, Ui } from '../parts';

export default function TimingAndLyrics() {
  return (
    <>
      <p>
        Three editors make a song easier to practice: the <Ui>beat map editor</Ui> marks where its sections and measures
        fall, and the <Ui>lyrics editor</Ui> and <Ui>chords editor</Ui> line the words and chords up with the music. All
        three are in the <Ui>Song</Ui> menu while a song is open. On a phone, that’s the ⋯ button in the player.
      </p>

      <HelpSection title="The beat map">
        <p>
          A song’s beat map is the list of where each section, measure and beat starts. Once a song has one, the player
          shows measure and beat numbers, <Ui>Jump to section</Ui> lists the sections, and the sheet music follows
          along. Managers and the Owner can edit it.
        </p>
        <Steps>
          <li>Open <Ui>Song</Ui> → <Ui>Edit beat map</Ui> and play the song.</li>
          <li>
            Tap along: <Key>S</Key> where a new section starts, <Key>M</Key> on the first beat of each measure, and{' '}
            <Key>B</Key> on other beats if you want them. Sections are named A, B, C and so on. On a phone, tap the{' '}
            <Ui>Section</Ui>, <Ui>Measure</Ui> and <Ui>Beat</Ui> buttons instead.
          </li>
          <li>Give sections real names (Verse, Chorus…) in the section list.</li>
          <li>
            Fix mistakes as you go: click a mark to select it and drag it, press <Key>Delete</Key> to remove it, or{' '}
            <Key>Z</Key> to undo. On a phone, the row under the buttons moves or deletes the mark you just made, or
            one you tap on the waveform.
          </li>
          <li>
            If the recording doesn’t follow the chart (an extra time round a vamp, a cut, a jump the score doesn’t
            show), click the number on the measure where it leaves the score and pick the score measure it goes to:
            type the number, or press <Ui>Link</Ui> and click the measure in the sheet music. The sheet music carries on
            from there, and the number turns red.
          </li>
        </Steps>
        <Note>
          If you’ve mapped the song in Transcribe!, <Ui>Import .xsc</Ui> brings its markers in. <Ui>Export .xsc</Ui>{' '}
          goes the other way, with a WAV of the current mix, and <Ui>Export MusicXML</Ui> makes a blank score with the
          section names as rehearsal marks.
        </Note>
      </HelpSection>

      <HelpSection title="Lyrics">
        <p>Owners, Managers and Contributors can add lyrics from <Ui>Song</Ui> → <Ui>Edit lyrics</Ui>.</p>
        <Steps>
          <li>
            Type or paste the lyrics, one line per line, or use <Ui>Import .txt</Ui>. A line that says{' '}
            <code>[Instrumental]</code> or <code>#INSTRUMENTAL</code> becomes an instrumental break.
          </li>
          <li>
            Add section labels with <Ui>+ Section</Ui> (Intro, Verse, Chorus…). They only show in the editor, to help you
            find your way; the band sees just the lyrics.
          </li>
          <li>
            Play the song and press <Key>Tab</Key> as each line starts. That stamps the line with the current time.
            Click a time to clear it and try again. On a phone, tap <Ui>Cue next line</Ui> instead, then use − and + to
            move the line’s time.
          </li>
          <li>Save. The lyrics now scroll along with the song for everyone.</li>
        </Steps>
        <p>
          The rest of the editor’s shortcuts are in <GuideLink slug="keyboard-shortcuts">Keyboard shortcuts</GuideLink>.
        </p>
      </HelpSection>

      <HelpSection title="Chords">
        <p>
          Owners, Managers and Contributors can add chords from <Ui>Song</Ui> → <Ui>Edit chords</Ui>. It has two ways in,
          and you can use both on the same song.
        </p>
        <p>
          <Ui>Grid</Ui> lays the song out in bars, one box per beat, from its beat map. Click a box and type:
        </p>
        <Steps>
          <li>
            Type a chord name and press <Key>Space</Key> for the next beat or <Key>Tab</Key> for the next bar. Spelling is
            forgiving: <code>am7</code>, <code>c-7</code> and <code>d/f#</code> become Am7, Cm7 and D/F#.
          </li>
          <li>
            <Key>/</Key> repeats the last chord, <Key>%</Key> copies the previous bar, and <Key>&lt;</Key> pushes a chord
            to the “and” before its beat (shown as ›).
          </li>
          <li>
            Clicking a box moves the playhead there. <Key>Ctrl</Key>+<Key>Enter</Key> plays from the box you’re on.
          </li>
          <li>
            <Key>Shift</Key>+click selects a range of beats. Delete clears it; <Key>Ctrl</Key>+<Key>C</Key> and{' '}
            <Key>Ctrl</Key>+<Key>V</Key> copy it somewhere else. Pasting replaces what was there, beat for beat.
          </li>
        </Steps>
        <p>
          <Ui>Stamp</Ui> is for parts with no bars to type into, like a free-time intro, or a song without a beat map:
        </p>
        <Steps>
          <li>
            Type the chords to place, in order, and press <Ui>Add</Ui>. Or use <Ui>Import sheet…</Ui> to paste or
            upload a whole chord sheet (ChordPro, or chords over lyrics copied from a site like Ultimate Guitar). You’ll
            see the sections and chords it found before adding them; each section’s name shows in the queue in gold.
          </li>
          <li>
            Play the song and press <Key>Tab</Key> as each chord starts. <Key>Shift</Key>+<Key>Tab</Key> takes the last
            one back. In the list, <Key>Shift</Key>+click selects a run of chords to delete. On a phone, tap the big{' '}
            <Ui>Stamp</Ui> button instead.
          </li>
          <li>
            <Ui>Snap</Ui> lines your stamps up with the beat, half beat or quarter beat. It never moves chords where
            there are no bars.
          </li>
        </Steps>
        <p>
          On a computer or tablet, the chord lane above the editor shows your changes as you go. Each chord also shows on the waveform as a
          pink line with its name. Drag one to move it (it snaps like a stamp), or click it to play from there. Save when
          you’re done.
        </p>
        <Note>
          If the beat map changes after chords were added, the editor says how many chords are now off the grid, and{' '}
          <Ui>Snap to grid</Ui> moves them back onto the nearest half beat.
        </Note>
      </HelpSection>

      <HelpSection title="Lining up videos">
        <p>
          If a song has a YouTube video (added in <Ui>Edit song</Ui>), Owners, Managers and Editors see a <Ui>Sync</Ui>{' '}
          button on it. Click it and the video stops following the song, so you can put both at the same
          moment, like the first downbeat: the video with its own controls, the song with the waveform. If the video
          was synced before, it opens paused where that sync puts it, so you only need to nudge it. <Key>,</Key> and{' '}
          <Key>.</Key> step the video back or ahead a frame. Then click{' '}
          <Ui>Set sync</Ui>. From then on the video keeps time with the song.
        </p>
      </HelpSection>

      <HelpSection title="Who can do what">
        <Bullets>
          <li>Beat map editor: Managers and the Owner.</li>
          <li>Lyrics editor, chords editor and video sync: Owners, Managers and Editors.</li>
        </Bullets>
        <p>The full list is in <GuideLink slug="roles-and-permissions">Roles and permissions</GuideLink>.</p>
      </HelpSection>
    </>
  );
}
