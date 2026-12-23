/**
 * IPL playoff matches: qualifiers, the eliminator and the final. Fantasy seasons end with the league stage,
 * because in the playoffs only four franchises play and a fantasy final would turn on whose players were knocked out.
 */
export const iplPlayoff = (stage: string) => /qualif|elimin|final|play-?off|semi/i.test(stage);
