# Camera hand gestures

Import the gestures a game needs from `src/core/tracking/gestures`. They consume measured landmarks from the existing camera feed. They have no DOM, camera-permission or rendering dependencies. Use one recognizer per anatomical hand, keep it across consecutive camera samples, and reset it on loss or when leaving the game.

| Recognizer | Input | Output |
| --- | --- | --- |
| `PinchGesture` | One hand's landmarks, measurement time in milliseconds, unmirrored camera aspect ratio, current time | `held` and a single `down` or `up` edge. An open hand arms detection. A quick approach of the thumb and index finger can trigger between frames. |
| `HandClosure` | One hand's landmarks, measurement time, camera aspect ratio | Confirmed `open` or `closed` posture and a `changed` flag. The first confirmed posture establishes a baseline. |
| `TwoHandZoom` | Currently pinched contacts in normalized image coordinates, measurement time, camera aspect ratio, viewport size | A relative zoom factor and pan in viewport pixels. A new pair starts at unit scale. While `cancel` is set, suppress individual click actions. |
| `ActiveGestureHands` | A camera frame, a per-hand evaluator and a tracking-loss callback | The selected anatomical side, its frame and its gesture state. A new press can take over when free. Set `keepOwner` while carrying an object. |

A game with a single shutter button can use pinch alone. In this example the caller supplies measurements for one associated hand and calls `pinch.reset()` when that hand disappears.

```ts
const pinch = new PinchGesture();

function onHand(hand: GestureHand, timestampMs: number, aspect: number) {
  const state = pinch.update(hand, timestampMs, aspect, performance.now());
  if (state?.edge === 'down') takePhoto();
}
```

For two-handed navigation, evaluate both pinches before applying a single-hand action. Supply the currently held contacts every frame, including an empty array after release. The first contact of each pair can appear in either order. The Galaxy Tree adapter also passes its projected positions for pan, and retains missing pinches briefly so reacquisition starts from a fresh baseline.

```ts
const result = zoom.update(pinchedContacts, timestampMs, aspect, viewport);
if (result.grab) {
  camera.pan(result.grab.dx, result.grab.dy);
  camera.scaleBy(result.grab.zoom);
}
if (!result.cancel) handleSingleHandSelection();
```

Bit Rescue consumes only the selected grip mode. On reacquisition with a held object, it synchronizes to a closed hand before accepting a new release. Cursor anchoring, docking, and camera movement belong to their respective games.
