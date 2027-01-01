# Design principles

**Design direction by Thomas Peters, Founder of Rapidual.** These are the rules his reviews keep coming back to, written down so every new screen starts from them. `docs/design-system.md` has the parts to build with.

## 1. Tell the truth

- Show real data or say there isn't any. Never a sample order, a made-up driver, or a guessed arrival time.
- If we know the distance and not the minutes, say the distance.
- Don't say "you weren't charged" unless the server said so.
- When something isn't built, leave it out or say "coming soon." Don't fake it.

## 2. One thing to do next

- Each screen has one main button, and it says what happens: "Request pickup · $27.99," not "Continue."
- Nothing is a dead end. An empty screen, an error, and a closed day all offer a next step.
- Say each thing once. If the title says it, the text under it doesn't.

## 3. The whole price, before they agree

- Every fee is a line, and the total is on the button.
- A fee for canceling shows before the cancel, and it's asked again if it changes.
- Money for a driver is described as money for a driver.

## 4. Talk like a person

- Short, warm, and plain. "Finding your driver," not "Matching in progress."
- An error says what happened and what to do. It never shows a code or a database message.
- Dates and times read the way people say them: "Tomorrow," "Thu, Dec 31," "8–11 AM."

## 5. Works for everyone, everywhere

- Every screen works at the largest text size, in light and dark, and with VoiceOver.
- Text has at least 4.5 to 1 contrast. Color is never the only signal.
- Touch targets are 44 points or more, and bigger for drivers, who wear gloves and stand in doorways.
- Things that can't be undone take a swipe or a second yes.

## 6. Calm by default

- Quiet colors, room to breathe, and one accent. Red is only for trouble.
- Motion shows what changed. It never gets in the way, and it respects Reduce Motion.
- Nothing scolds. Saying no to a trip "never counts against you."

## 7. Some things stay as they are

Founder decisions a redesign has to keep:

- The Home layout, the bag picker, and the savings figures with their ⓘ notes
- Bag prices: $7, $6.50, $6, $5.50, and $5
- A retailer's logo shows in Same-Day Stores, on white, once an admin loads it. Without one, its name fills the tile in our own type. Never a stand-in, a redraw, or a near copy. No retailer's file goes in this repo. The name in local stores is text.
- A real map, centered on Newport Beach until we know where someone is

## Checking a screen

Before a design PR is ready:

- [ ] Light, dark, and the largest text size, with screenshots
- [ ] Loading, empty, error, and offline
- [ ] Every sentence is true for a brand-new customer with no data
- [ ] One main button, and a way back
- [ ] VoiceOver reads the screen in order, and every button has a name
