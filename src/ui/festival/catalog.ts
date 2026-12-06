import { getLanguage } from '../../i18n';
import type { FestivalId } from '../../core/festival/types';
export function say(hu: string, en: string, de: string): string {
  const language = getLanguage();
  return language === 'hu' ? hu : language === 'de' ? de : en;
}
export const ids: FestivalId[] = ['jungle','ferry','build','herd','paint','rover','glider'];
export function festivalId(value:string|null): FestivalId | undefined {
  return ids.find(id=>id===value);
}
export const titles: Record<FestivalId,string> = {
  jungle:'Jungle Relay', ferry:'Glow Ferry', build:'Bridge Foundry',
  herd:'Magnet Meadow', paint:'Prism Studio', rover:'Orbit Rally', glider:'Slipstream Glider',
};
export const accents: Record<FestivalId,string> = {
  jungle:'#83f7ac', ferry:'#85deff', build:'#ffc277', herd:'#b5f089', paint:'#ee9fff', rover:'#ffaaa2', glider:'#8ff3dc',
};
export function description(id:FestivalId):string {
  switch(id) {
    case 'glider': return say('Repülj át a fénycsövön Bit mókusruhájában.','Fly through the light tunnel in Bit’s wingsuit.','Fliege in Bits Wingsuit durch die Lichtröhre.');
    case 'jungle': return say('Törj utat Bitnek a neonőserdőben.','Carve a path for Bit through the neon jungle.','Bahne Bit einen Weg durch den Neondschungel.');
    case 'ferry': return say('Egyensúlyozz át egy billegő kis utast a kapukon.','Balance a tiny passenger through the gates.','Balanciere deinen kleinen Passagier durch die Tore.');
    case 'herd': return say('Mágneses pásztorbotoddal vezesd haza a kóbor állatkákat.','Guide stray critters home with a magnetic shepherd’s wand.','Führe die Streuner mit deinem Magnetstab nach Hause.');
    case 'build': return say('Építs átjárót a kockacicáknak.','Build a crossing for the cube cats.','Baue einen Übergang für die Würfelkatzen.');
    case 'paint': return say('Fesd meg a neonképet egy világító ecsettel.','Paint a neon mural with a luminous brush.','Male ein Neonbild mit einem leuchtenden Pinsel.');
    case 'rover': return say('Vezesd át a kockacica járgányát a tíz kapun.','Drive the cube cat’s rover through ten gates.','Fahre mit der Würfelkatze durch zehn Tore.');
  }
}
export function instructions(id:FestivalId,level=1):string {
  switch(id) {
    case 'glider': return say('Tárd szét a karod. Emeld mindkét kezed az emelkedéshez, engedd le őket a süllyedéshez. Arra kanyarodsz, amelyik oldalt lejjebb tartod. Repülj át a tizenöt karikán, mielőtt harmadszor is elvéted a kaput.', 'Spread your arms. Raise both hands to climb and lower them to descend. Dip one side to bank that way. Fly through fifteen hoops before your third miss.', 'Breite die Arme aus. Hebe beide Hände zum Steigen und senke sie zum Sinken. Senke eine Seite, um dorthin zu lenken. Fliege durch fünfzehn Ringe, bevor du den dritten verfehlst.');
    case 'jungle': return say('Célozz a sávra. Kézzel csippents, bottal suhints. A fénylő sávban, a vonalnál vágd át az indát. A piros akadályt kerüld ki.','Aim at a lane. Pinch or sweep the wand to slash. Slash the vine in the glowing lane at the line. Dodge red barricades.','Ziele auf eine Spur. Schneide per Pinch oder Stabschwenk. Durchtrenne die Ranke auf der Leuchtspur an der Linie. Weiche roten Sperren aus.');
    case 'ferry': if (level===2) return say('A lámpák előre mutatják a kanyart. Emeld vagy süllyeszd a kompot, és döntsd a járattal párhuzamosra. Három ütközésig juthatsz el a kockás célig.', 'The lights show the bend ahead. Adjust your height and tilt the ferry along the passage. Reach the chequered finish before your third collision.', 'Die Lichter zeigen die nächste Kurve. Passe die Höhe an und neige die Fähre entlang des Gangs. Erreiche das karierte Ziel vor dem dritten Zusammenstoß.');
      return say('Emeld vagy süllyeszd a botot a nyíláshoz. Finom ellendöntéssel tartsd középen az utast. A végén a szűk kapuk fel-le mozognak.','Raise or lower the wand to the opening. Counter-tilt gently to keep the passenger centred. The last narrow gates move up and down.','Hebe oder senke den Stab zur Öffnung. Halte den Passagier mit sanftem Gegenlenken in der Mitte. Die letzten engen Tore bewegen sich auf und ab.');
    case 'herd': if (level===2) return say('Lassan tereld őket a híd közepére, aztán át az arany karámba. A leeső állatok visszakerülnek a partra.',
      'Guide them slowly through the middle of the bridge and into the gold pen. Animals that fall return to the bank.',
      'Führe die Tiere langsam über die Brückenmitte ins goldene Gehege. Gestürzte Tiere kehren ans Ufer zurück.');
    return say('Közelíts a bot hegyével, és lassan vezesd a kisállatokat az arany karámba. Kerüld a tavat. Suhintással több állatot is magadhoz vonzhatsz.','Approach with the tip and lead the critters slowly to the gold pen. Avoid the pond. A sweep draws in a wider group.','Nähere dich mit der Spitze und locke die Tiere langsam ins goldene Gehege. Umgehe den Teich. Ein Schwung zieht weitere Tiere an.');
    case 'build': return say('Tartsd a hegyet egy világító + jelen, vagy koppints rá. A szomszédos sorba is építhetsz. Keresd a kerülőt a sziklák körül, és juttasd át a három kockacicát, mielőtt lemerül a járművük.','Hold over a glowing + or tap it to lay a tile. You can step one row sideways. Go around the rocks and get three cube cats across before their vehicles run out of power.','Halte die Spitze auf ein leuchtendes + oder tippe darauf. Ein Feld zur Seite ist erlaubt. Umgehe die Felsen und bring drei Würfelkatzen vor Akkuende ans Ziel.');
    case 'paint': return say('Vedd fel a világító ecsetet a palettáról. Haladj sorban a pulzáló pontokon. Rajzold meg a kockacica körvonalát, két szemét és orrát. Az ütemre zárás bónuszt ér.','Pick up the glowing brush from the palette. Follow the pulsing dots to trace the cube cat’s outline, eyes and nose. Close a stroke on the beat for a bonus.','Wähle den leuchtenden Pinsel und folge den pulsierenden Punkten der Reihe nach. Zeichne Umriss, Augen und Nase der Würfelkatze nach. Ein Abschluss im Takt bringt Bonuspunkte.');
    case 'rover': return say('Vezesd a cicát a világító kapu közepére. Döntéssel vagy oldalra mozgatással kormányzol, felfelé mozgatva gyorsítasz. Tíz kapun kell átjutni, három ütközésig.','Guide the cat through the centre of each glowing gate. Tilt or move sideways to steer and move up to speed up. Clear ten gates before the third crash.','Lenke die Katze durch die Mitte der leuchtenden Tore. Neigen oder seitliches Bewegen lenkt, Anheben beschleunigt. Schaffe zehn Tore vor dem dritten Zusammenstoß.');
  }
}
