# Playing together

Up to eight people work on one song. One of them is the host: the song stays in the host's library, and the session ends when the host leaves.

## Start a session

1. Open the song and press the people button at the top right.
2. Type your name and choose **Start with this song**.
3. Fragor asks how your friends come in:

| | Over a relay | Straight to your computer |
|---|---|---|
| You need | The address of a relay: your own, or a friend's | The same home network, a private network such as Tailscale, or an open port on your router |
| Friends need | The Fragor app, or only a browser | The Fragor app |
| You pass on | A code such as `K7QF-2MXP`, or a link | A long invite that starts with `fragor1.` |
| Who could read along | Whoever runs the relay | Nobody |

There is no public relay. `docs/SELF_HOSTING.md` shows how to run one; a very small server is enough.

**Straight to your computer**: at home, leave the address empty. Windows asks once whether Fragor may use the network; allow it for private networks.
For friends elsewhere without a private network, forward TCP port 8107 on your router to your computer and type your public address.

On a Fragor server with accounts none of this is needed: copy the invite and send the link.

## Join one

Press the people button, type your name, and paste the invite or type the code. For a code, Fragor asks the relay that you
used last; add the relay's name for another one, `K7QF-2MXP@relay.example.org`. The link always works. Without the app, open the link in Chrome or Edge.

## What the host decides

**Rules** in the people panel holds what new people may do, and the arrow next to a name changes it for one person.

- **Editor**: changes the song. Switches take away notes and patterns, arrangement, instruments, mixer and effects, or automation.
- **Listener**: plays the song, chats and reacts.
- **Guests may keep a copy**: with this off, Fragor gives no copy away. It can't stop somebody determined, because their computer has to have the song
  to play it.
- **New people can come in**: turn it off when everybody is there.

Guests see and hear only this song and its sounds, nothing else of your library. The sounds include samples you added, so share only what you may.

## Good to know

- Everybody plays for themselves. **Listen together** makes play, stop and jumps count for all who joined it.
- Undo takes back your own changes only.
- What you try out, such as a melody from the wizard or one you sang, is heard by the others too until you keep it or put it back. Your microphone never is.
- Everybody needs the same version of Fragor. If not, it says so when somebody joins.
- A symbol on a tab shows who is in it. Click a name to follow that person.
- Reactions rise from your cursor. In the playlist you can pin one to a bar, with a few words; it stays in the song.
- When the connection drops, go on working. Fragor reconnects and sends what you did. If the host drops out, they have two minutes to come back.
- Something went wrong? The song menu keeps older versions.

## When it does not work

| | |
|---|---|
| "Can't reach the host" with a direct invite | The host's firewall, or a router without the open port. Try a relay |
| The invite is refused after the host started a new session | Every session has a new invite |
| The microphone can't be used in a browser | Browsers allow it only over `https://` or on the same computer, as with sound |
| No sound in a browser | Browsers play Fragor only over `https://` or on the same computer |
| The window does not open | The log is `fragor.log` in the data folder. `FRAGOR_BROWSER` names a browser to use |
