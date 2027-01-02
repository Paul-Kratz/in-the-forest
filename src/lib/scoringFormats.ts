import type { IScoringFormat, IScoringZone } from "@/models";

export const miss: IScoringZone = {
  id: "m",
  label: "Miss",
  points: 0,
  isHit: false,
};

const ringZones: IScoringZone[] = [
  { id: "11", label: "11", points: 11, isHit: true, isTiebreaker: true },
  { id: "10", label: "10", points: 10, isHit: true },
  { id: "8", label: "8", points: 8, isHit: true },
  { id: "5", label: "5", points: 5, isHit: true },
];

const worldArcheryZones = [...ringZones, miss];

const walkUpZones = (kill: number, wound: number): IScoringZone[] => [
  { id: "k", label: "Kill", points: kill, isHit: true },
  { id: "w", label: "Wound", points: wound, isHit: true },
];

const animalArrows = [
  { label: "1st arrow", zones: walkUpZones(20, 18) },
  { label: "2nd arrow", zones: walkUpZones(16, 14) },
  { label: "3rd arrow", zones: walkUpZones(12, 10) },
];

const standardZones: IScoringZone[] = [
  { id: "k", label: "Kill", points: 10, isHit: true, isTiebreaker: true },
  { id: "v", label: "Vital", points: 8, isHit: true },
  { id: "w", label: "Wound", points: 5, isHit: true },
  miss,
];

export const formats: IScoringFormat[] = [
  {
    id: "sifa_big_game",
    name: "Big Game",
    organization: "SIFA",
    rules: {
      defaultTargets: 18,
      stopOnFirstHit: true,
      arrows: [
        {
          label: "1st arrow",
          zones: walkUpZones(20, 16),
        },
        {
          label: "2nd arrow",
          zones: walkUpZones(14, 10),
        },
        {
          label: "3rd arrow",
          zones: walkUpZones(8, 4),
        },
      ],
    },
  },
  {
    id: "ifaf_sbg",
    name: "Standard Big Game (24-point Inner Kill)",
    organization: "IFAF",
    rules: {
      defaultTargets: 18,
      stopOnFirstHit: true,
      arrows: [
        {
          label: "1st arrow",
          zones: [
            { id: "ik", label: "Inner Kill", points: 24, isHit: true },
            ...walkUpZones(20, 16),
          ],
        },
        { label: "2nd arrow", zones: walkUpZones(14, 10) },
        { label: "3rd arrow", zones: walkUpZones(8, 4) },
      ],
    },
  },
  {
    id: "ifaa_uar",
    name: "Unmarked Animal Round (UAR)",
    organization: "IFAA",
    rules: {
      defaultTargets: 14,
      stopOnFirstHit: true,
      arrows: animalArrows,
    },
  },
  {
    id: "ifaa_mar",
    name: "Marked Animal Round (MAR)",
    organization: "IFAA",
    rules: {
      defaultTargets: 28,
      stopOnFirstHit: true,
      arrows: animalArrows,
    },
  },
  {
    id: "ifaa_hunting",
    name: "3D Hunting",
    organization: "IFAA",
    rules: {
      defaultTargets: 28,
      stopOnFirstHit: true,
      tiebreakerLabel: "Kills",
      arrows: [
        {
          zones: [
            { id: "k", label: "Kill", points: 20, isHit: true, isTiebreaker: true },
            { id: "v", label: "Vital", points: 16, isHit: true },
            { id: "w", label: "Wound", points: 10, isHit: true },
          ],
        },
      ],
    },
  },
  {
    id: "ifaa_standard",
    name: "3D Standard",
    organization: "IFAA",
    rules: {
      defaultTargets: 28,
      stopOnFirstHit: false,
      tiebreakerLabel: "Kills",
      arrows: [{ zones: standardZones }, { zones: standardZones }],
    },
  },
  {
    id: "wa_3d",
    name: "World Archery 3D",
    organization: "WA",
    rules: {
      defaultTargets: 24,
      stopOnFirstHit: false,
      tiebreakerLabel: "11s",
      arrows: [{ zones: worldArcheryZones }, { zones: worldArcheryZones }],
    },
  },
  {
    id: "ibo_3d",
    name: "IBO 3D",
    organization: "IBO",
    rules: {
      defaultTargets: 20,
      stopOnFirstHit: true,
      tiebreakerLabel: "11s",
      arrows: [{ zones: ringZones }],
    },
  },
];
