"""Says how the chat moves in a film of the phone's screen: how far in each frame, and whether it goes back and forth.
It needs ffmpeg and numpy. Usage: python3 film-moves.py <film> [--only-look] [--steps]"""
import subprocess, sys
import numpy as np

width, height, rate = 240, 480, 60
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', sys.argv[1], '-vf', f'fps={rate},scale={width}:{height}', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
frames = np.frombuffer(raw, np.uint8).reshape(-1, height, width).astype(np.int16)
top, bottom, reach = 80, 330, 90  # Between the header and the message box. The film has 480 rows, whatever the phone has.
moves, last = [], 0
for index in range(1, len(frames)):
    before, now = frames[index - 1][top:bottom], frames[index][top:bottom]
    if np.abs(before - now).mean() < .15: continue
    # The words that were there before: which shift brings most of them to where they are now?
    def off(shift):
        a = before[max(0, shift):bottom - top + min(0, shift)]; b = now[max(0, -shift):bottom - top - max(0, shift)]
        return np.abs(a - b).mean()
    costs = {shift: off(shift) for shift in range(-reach, reach + 1)}
    best = min(costs, key=lambda shift: (costs[shift], abs(shift)))
    if best and costs[best] < costs[0] * .6: moves.append((index / rate, best, (index - last) / rate if last else 0)); last = index
steps, turns = [], 0
for time, shift, _ in moves:
    if not steps or time - steps[-1][-1][0] > .3: steps.append([])
    elif abs(shift) > 1 and any(abs(other) > 1 and np.sign(other) != np.sign(shift) for _, other in steps[-1][-3:]): turns += 1  # One row can be an error of the film.
    steps[-1].append((time, shift))
scale = 100 / height
for step in steps:
    if '--steps' in sys.argv: print([round(s * scale, 1) for _, s in step])
    print(f'{step[0][0]:5.2f}s for {step[-1][0] - step[0][0]:4.2f}s: {sum(s for _, s in step) * scale:6.1f}% of the screen in {len(step):2d} frames, at most {max(abs(s) for _, s in step) * scale:4.1f}%')
print(f'{len(steps)} movements, {turns} turns')
most = max((abs(shift) for _, shift, _ in moves), default=0) * scale
if '--only-look' not in sys.argv: assert steps and most < 9 and not turns and all(len(step) > 3 for step in steps if abs(sum(s for _, s in step)) * scale > 3), 'the chat jumps or goes back and forth'
