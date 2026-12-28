import type { Faculty } from "@/stores/term";

// Two campus silhouettes, drawn in the same four inks as a pair of prints.
export function FacultyArt({ faculty }: { faculty: Faculty }) {
  const arts = faculty === "ARTSC";
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 180"
      preserveAspectRatio="xMidYMax slice"
      className="h-full w-full transition-transform duration-300 ease-out motion-safe:group-hover:scale-[1.035] dark:brightness-90"
      style={{ background: arts ? "#f5e6cb" : "#d7e9f2", color: arts ? "#593831" : "#193e59" }}
      stroke="currentColor"
      strokeLinejoin="round"
      strokeWidth="1.4"
    >
      <circle cx={arts ? 107 : 253} cy="70" r="43" fill={arts ? "#efa360" : "#89bdde"} stroke="none" />
      <path d="M18 60h58m-45-6h20m214-6h74m-54-6h27M6 93h120m118-6h116" strokeOpacity=".28" />
      <path d="M130 36q5-2 8 3 2-6 9-6m-30 14q4-1 6 2 2-4 6-4" fill="none" />
      {arts ? <StoneHall /> : <GlassHall />}
      {[[-3, 95], [333, 114], [315, 135], [20, 134]].map(([x, y]) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <path d="M0 48Q-12 43-6 30Q-8 18 2 17Q3 3 16 2Q30 2 32 17Q41 19 39 33Q46 52 23 53H6Z" fill={arts ? "#ae6045" : "#578ba3"} />
          <path d="M16 85V18m0 22L5 31m11 17 13-16" fill="none" strokeWidth="2" />
        </g>
      ))}
      <path d="M0 173h360v7H0" fill="currentColor" />
    </svg>
  );
}

function StoneHall() {
  return (
    <g fill="#ffedcd">
      <path d="M26 174v-62l23-26h262l23 26v62Z" fill="#d98657" />
      <path d="M26 174v-62h308v62M24 115h312M24 143h312" />
      {[38, 61, 84, 107, 243, 266, 289, 312].map((x) => (
        <g key={x} transform={`translate(${x} 0)`} fill="currentColor">
          <path d="M0 137v-12a5 5 0 0 1 10 0v12ZM0 168v-14a5 5 0 0 1 10 0v14Z" />
          <path d="M5 121v16m0 12v19" stroke="#ffedcd" />
        </g>
      ))}
      <path d="M124 174V95l56-45 56 45v79M118 96l62-51 62 51" />
      <path d="M145 174V43h70v131M141 46V31h10v6h10v-6h12v6h14v-6h12v6h10v-6h10v15Zm1 5h76m-77 49h78m-78 5h78" />
      {[153, 173, 193].map(x => (
        <g key={x} transform={`translate(${x} 0)`}>
          <path d="M0 89V66a7 7 0 0 1 14 0v23Z" fill="#b9603f" />
          <path d="M7 60v29M0 70h14m-2-2v20M2 68v20" />
        </g>
      ))}
      <path d="M152 174v-28a28 28 0 0 1 56 0v28M158 174v-28a22 22 0 0 1 44 0v28" fill="#dd8d61" />
      <path d="M164 174v-28a16 16 0 0 1 32 0v28Z" fill="currentColor" />
      <path d="M180 132v42m-15-26h30" stroke="#e4aa77" />
    </g>
  );
}

function GlassHall() {
  return (
    <g fill="#ebf6fa">
      <path d="M20 174V97l64-8v85m190 0V77l63 13v84" fill="#7ca7bd" />
      <path d="M20 107h316M20 126h316M20 145h316" />
      <path d="M64 174V62l143-36 98 35v113Z" />
      <path d="M207 26v147h98V61Z" fill="#6896b2" />
      <path d="M64 69l143-35 98 34m-241 17 143-30 98 30M64 101l143-24 98 24M64 118l143-18 98 18M64 134l143-13 98 13" fill="none" />
      {Array.from({ length: 9 }, (_, i) => (
        <path key={i} d={`M${74 + i * 15} ${67 - i * 3.65}V135`} />
      ))}
      {Array.from({ length: 6 }, (_, i) => (
        <path key={i} d={`M${221 + i * 15} ${39 + i * 5.25}V135`} />
      ))}
      <path d="M49 174v-46l160-15 104 16v45Z" />
      <path d="M56 174v-39l153-14 96 14v39Z" fill="currentColor" />
      <path d="M49 128l28 46 33-52 26 52 35-57 38 57 29-56 30 56 33-46" fill="none" strokeWidth="5" stroke="#ecf6fa" />
      <path d="M147 174v-28h64v28m-42-28v28m20-28v28" fill="#98cce2" />
    </g>
  );
}
