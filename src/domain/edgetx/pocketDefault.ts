import { POCKET_2_12_4 } from "./profile";

export const POCKET_DEFAULT_SOURCE = Object.freeze({
    profileId: POCKET_2_12_4.id,
    sourceCommit: POCKET_2_12_4.sourceCommit,
    companionVersion: "2.12.4",
    archiveSha256: "8fb6b6f7f24a5e5d96290c664522f669769d23cd5ede6329bf91ee5ee909faf3",
    modelSha256: "0565be6bfb85f4fb7f7374defdc7eead69c82052a330b0ec9943152937a99ee5",
    templateSetup: "21",
    capturedStickMode: "1",
    name: "MODEL01",
    radioWritesQualified: false,
});

// Keep the verified Companion capture exact; omitted RF/module IDs must not be invented.
const text = `semver: 2.12.4
header:
  name: MODEL01
  bitmap: ""
  labels: ""
noGlobalFunctions: 0
thrTrim: 0
trimInc: 0
displayTrims: 0
ignoreSensorIds: 0
showInstanceIds: 0
disableThrottleWarning: 0
enableCustomThrottleWarning: 0
customThrottleWarningPosition: 0
beepANACenter: 0
extendedLimits: 0
extendedTrims: 0
throttleReversed: 0
checklistInteractive: 0
mixData:
  - destCh: 0
    srcRaw: I0
    weight: 100
    swtch: NONE
    curve:
      type: 0
      value: 0
    delayPrec: 0
    delayUp: 0
    delayDown: 0
    speedPrec: 0
    speedUp: 0
    speedDown: 0
    carryTrim: 0
    mltpx: ADD
    mixWarn: 0
    flightModes: 000000000
    offset: 0
    name: ""
  - destCh: 1
    srcRaw: I1
    weight: 100
    swtch: NONE
    curve:
      type: 0
      value: 0
    delayPrec: 0
    delayUp: 0
    delayDown: 0
    speedPrec: 0
    speedUp: 0
    speedDown: 0
    carryTrim: 0
    mltpx: ADD
    mixWarn: 0
    flightModes: 000000000
    offset: 0
    name: ""
  - destCh: 2
    srcRaw: I2
    weight: 100
    swtch: NONE
    curve:
      type: 0
      value: 0
    delayPrec: 0
    delayUp: 0
    delayDown: 0
    speedPrec: 0
    speedUp: 0
    speedDown: 0
    carryTrim: 0
    mltpx: ADD
    mixWarn: 0
    flightModes: 000000000
    offset: 0
    name: ""
  - destCh: 3
    srcRaw: I3
    weight: 100
    swtch: NONE
    curve:
      type: 0
      value: 0
    delayPrec: 0
    delayUp: 0
    delayDown: 0
    speedPrec: 0
    speedUp: 0
    speedDown: 0
    carryTrim: 0
    mltpx: ADD
    mixWarn: 0
    flightModes: 000000000
    offset: 0
    name: ""
expoData:
  - srcRaw: Ail
    scale: 0
    mode: 3
    chn: 0
    swtch: NONE
    flightModes: 000000000
    weight: 100
    offset: 0
    curve:
      type: 0
      value: 0
    trimSource: 0
    name: ""
  - srcRaw: Ele
    scale: 0
    mode: 3
    chn: 1
    swtch: NONE
    flightModes: 000000000
    weight: 100
    offset: 0
    curve:
      type: 0
      value: 0
    trimSource: 0
    name: ""
  - srcRaw: Thr
    scale: 0
    mode: 3
    chn: 2
    swtch: NONE
    flightModes: 000000000
    weight: 100
    offset: 0
    curve:
      type: 0
      value: 0
    trimSource: 0
    name: ""
  - srcRaw: Rud
    scale: 0
    mode: 3
    chn: 3
    swtch: NONE
    flightModes: 000000000
    weight: 100
    offset: 0
    curve:
      type: 0
      value: 0
    trimSource: 0
    name: ""
inputNames:
  0:
    val: Ail
  1:
    val: Ele
  2:
    val: Thr
  3:
    val: Rud
swashR:
  type: TYPE_NONE
  value: 0
  collectiveSource: NONE
  aileronSource: NONE
  elevatorSource: NONE
  collectiveWeight: 0
  aileronWeight: 0
  elevatorWeight: 0
thrTraceSrc: Thr
thrTrimSw: 0
potsWarnMode: WARN_OFF
potsWarnEnabled: 0
jitterFilter: GLOBAL
displayChecklist: 0
telemetryProtocol: 0
varioData:
  source: none
  centerSilent: 0
  centerMax: 0
  centerMin: 0
  min: 0
  max: 0
rssiSource: none
rfAlarms:
  warning: 45
  critical: 42
disableTelemetryWarning: 0
trainerData:
  mode: OFF
  channelsStart: 0
  channelsCount: 0
  frameLength: 0
  delay: 0
  pulsePol: 0
modelRegistrationID: ""
hatsMode: GLOBAL
usbJoystickExtMode: 0
usbJoystickIfMode: JOYSTICK
usbJoystickCircularCut: 0
radioGFDisabled: GLOBAL
radioTrainerDisabled: GLOBAL
modelHeliDisabled: GLOBAL
modelFMDisabled: GLOBAL
modelCurvesDisabled: GLOBAL
modelGVDisabled: GLOBAL
modelLSDisabled: GLOBAL
modelSFDisabled: GLOBAL
modelCustomScriptsDisabled: GLOBAL
modelTelemetryDisabled: GLOBAL`;

export function pocketDefaultBytes(): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(text);
}
