# A Catspirits irányításának feladatlistája

## Első kör

- [x] A közös menüben az egér vagy érintés és a kézkurzor közül egyszerre egy eszköz jelöljön ki célpontot. A megkezdett csippentést vagy fizikai húzást ugyanaz a forrás zárja le.
- [x] Bit Rescue-ban másik mutató mozgása, felengedése vagy megszakítása közben maradjon meg az aktív húzás.
- [x] Cyber Jumperben a sávváltáshoz és ugráshoz használt húzásnak legyen saját kezdőpontja és mutatóazonosítója.
- [x] Magnet Meadow mindkét pályáján legyen alapértelmezett az automatikus kamerás mód. Három egymást követő, különálló botmérés után a bot vezessen. Rövid takarás után a bot folytathassa a terelést. Az utolsó mérés után 350 ms elteltével egy friss kézminta vegye vissza az irányítást.
- [x] Forrásváltáskor maradjon meg a pálya, a pont és az idő. A váltás önmagában ne indítson terelőimpulzust. A kézi módválasztás és a korábbi rekordok maradjanak elérhetők.

## Glow Ferry

- [x] Mindkét pályán működjön a virtuális bot két külön tenyérből. A középpont adja a helyzetet, a két végpont magasságkülönbsége a dőlést.
- [x] A Fényalagút legyen végigjárható kétirányú döntéssel. A vízszintesen tartott komp ütközzön a szűk kanyarokban akkor is, ha a középpontja követi az utat.
- [x] Automatikus módban a mért jelölőbot vegye át az irányítást, letételkor két kézzel folytatódjon ugyanaz a kör.

## Újrahasználható kézgesztusok

- [x] A menü, a Galaxisfa és a Bit Rescue ugyanazon mintán, ugyanabban a pillanatban ismerje fel a bal és jobb kéz csippentését.
- [x] A robot kéznyitással és kézcsukással is irányítható maradjon. A fogást indító kéz követésének megszakadása ne engedje el a tárgyat.
- [x] A Galaxisfa kétkezes nagyítása maradjon elérhető. A nagyítás felengedése ne válasszon ki egy célpontot.
- [x] Egy új játék külön is átvehesse bármelyik gesztust. [Fejlesztői példák](hand-gestures.md)

## Arcade-játékok

- [x] A hét küldetés automatikus irányítással induljon. A kézi felülbírálás és az egér vagy érintés beállítása legyen összecsukható.
- [x] Jungle Relayben a frissen felismert bot vagy kéz csak új, szándékos akcióval vághasson. Magnet Meadow-ban ugyanez vonatkozzon a terelőimpulzusra.
- [x] Bridge Foundryban induljon elölről az építéshez szükséges várakozás. Prism Studióban az új eszköz megmozdításáig legyen felemelve az ecset, az elkészült rajz maradjon meg.
- [x] Orbit Rallyban a futam és a fokozatos kormányzás maradjon folytonos. Glow Ferryben és a Slipstream Gliderben a bot letétele után két tenyérrel lehessen folytatni.
- [x] A mókusruhás siklócica pályája két tenyér emelésével és döntésével legyen végigrepülhető.

## Hátralévő kipróbálás és kiterjesztés

- [ ] Fizikai bottal asztali kamerán és iPhone-on próbáljuk ki a híd két szélét, a gyors felvételt, a rövid takarást és a bot letételét. Mérjük meg a váltási időt és a képfrissítést. Az automatikus mód üresjáratban legfeljebb másodpercenként nyolcszor keres botot.
- [ ] Neon Blade-ben új vágás kezdődjön eszközváltáskor. Neon Popban maradjon meg a második szint kéz–szín párosítása és a matekpályák feladatváltási türelmi ideje.
- [ ] A Galaxisfa egykezes célzását kapcsoljuk a közös kurzorhoz. A kétkezes forgatás és nagyítás a gesztus végéig a pályáé legyen.
- [ ] A menükben próbáljuk ki a bottal rámutatást látható visszaszámlálással. A célpont elhagyása szakítsa meg a kiválasztást.
