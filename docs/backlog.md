## Exclusivly for Axe FXII-XL

- [] blocks read and modify
- [x] wiring between blocks
- [x] add an effect block
- [x] save preset
- [] scenes
- [] verify blocks parameters values
- [] views Grid / full / map / auto
- [] CPU
- [] controller

### To check on the device

Parameters

- [] values and units match the front panel (knobs currently show 0-10, not %, ms, dB or Hz)
- [] parameter names and lists match the front panel
- [] edit Amp and Cab
- [] edit Drive
- [] edit Filter, Parametric EQ and Graphic EQ
- [] edit FX Loop
- [] edit Delay (only feedback and bypass checked)
- [] edit Chorus (only effect type and mix checked)
- [] edit the other block families (reverb, flanger, phaser, pitch, compressor...)
- [] wah: edit parameters and check that the curve updates
- [] X/Y: read and edit a block while channel Y is active
- [] bypass of every block type, including the bypass mode
- [] undo after a type change (only the type is restored, other settings are reset)

Grid

- [] add and remove other blocks than Chorus 1, including second instances
- [] move a block
- [] remove a block that receives cables
- [] undo after removing or moving a block (settings may be lost)
- [] multi-step edit that fails (partial changes may remain)

Presets

- [] select presets, including unsaved changes warning (selection is not confirmed by the device)
- [] preset names on all banks
- [] save over the currently loaded preset (only a save to another slot was checked)
- [] saved preset is still there after a power cycle
- [] changes made on the front panel or footswitches show up in Axis (may need a reload)

Modifiers

- [] read other modifiers than Wah 1 Control with External 1

Compatibility

- [] other XL firmware versions

### Not supported yet

- [] display real units on knobs
- [] select X/Y channel
- [] edit modifiers (assign a footswitch or pedal)
- [] backup and restore presets
- [] change a block type from the block palette
- [] block library
- [] tuner
- [] meters
- [] tempo / metronome

## All devices

- [] in preset list: when the name is empty, the label is "preset x", but it's better to have a visual difference with other presets (italic?, color?)
- [] preset navigation fix width otherwise arrow moves