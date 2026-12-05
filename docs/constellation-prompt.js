export const constellationModel = "claude-sonnet-5-5";
export function constellationLetter(storiesText, no) { return "@@constellation:" + no + "@@" + storiesText; }
export function constellationText(answers) { return "@@CT@@" + JSON.stringify(answers) + "@@/CT@@"; }
export const constellationRules = "@@constellationRules";
