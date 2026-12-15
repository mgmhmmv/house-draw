/**
 * Template layouts, designed by the AI architect, reviewed by the structural engineer against the
 * BS 8110 frame and checked against the planning rules (see worker/aiProject.ts), then fixed here.
 * Generated; edit by re-running the design, not by hand.
 */
import type { AiDesign } from './buildFromDesign';

export const TEMPLATE_DESIGNS: { id: string; name: string; size: string; blurb: string; design: AiDesign }[] = [
  {
    "id": "m2000-1",
    "name": "2000 sq ft · single storey",
    "size": "40 × 50 ft plot",
    "blurb": "3 en-suite bedrooms, open living and dining, kitchen with laundry, guest WC. House 10.8 x 11.0 m, flat roof.",
    "design": {
      "attached_baths": "all",
      "reasoning": "Brief: a single-storey house with 3 bedrooms (one master), each with its own en-suite entered only from the bedroom. It also asks for a kitchen with laundry opening to the back yard, open living and dining, a front porch, a guest WC, a flat roof with parapet, a 1.8 m boundary wall with sliding gate and pedestrian door, and motorbike space in front. I assumed 3.0 m floor to floor, solar power, split AC in bedrooms, living and dining, and durable grey tiles.\n\nSite: the plot is 40 × 50 ft (12.19 × 15.24 m) with the street to the south. The building is 10.8 × 11.0 m, set 0.6 m from the west boundary, 1.2 m from the rear and 3.04 m from the street. The front yard takes motorbikes, a bin store by the gate and the entrance path, and leaves well over 1.5 m between gate and house. The sliding gate is on the west of the frontage, and the pedestrian door is beside it, leading to the porch.\n\nZoning: the north band holds the Master Bedroom with Bath 1, then Kitchen and Laundry facing the back yard. A 1.2 m Hall runs east-west behind the master and serves Bedroom 2. Bedroom 2 and Bedroom 3 are stacked on the west with their baths beside them, and Bedroom 3 is set back from the street. Dining, Living, Porch and Guest WC form the east zone, facing the street and the breeze.\n\nCirculation: visitors enter the Porch, then the Living room, which is open to Dining and the Hall. Bedroom 3 opens onto Living, which shares 1.1 m of wall with it, and also onto the Porch. Bedroom 2 and the Master open onto the Hall.\n\nVentilation: every habitable room has an outside wall, and Living and Dining have openings on two sides. Bathrooms use extract fans.\n\nWet areas and structure: Kitchen and Laundry sit together on the north wall. The baths sit on the same grid lines, so the drains are short. Grid lines are at x = 0, 1.7, 4.1, 5.8, 8.4 and 10.8, and spans are about 5 m or less.",
      "name": "3-bed en-suite family house, single storey, flat roof",
      "summary": "A 10.8 × 11.0 m single-storey house on a 12.19 × 15.24 m plot. Bedrooms with en-suites sit on the west. Kitchen and laundry are at the back. Open dining and living are on the east, with a front porch and guest WC. A 3 m motorbike yard is in front.",
      "plot": {
        "width": 12.19,
        "depth": 15.24
      },
      "offset": {
        "x": 0.6,
        "y": 1.2
      },
      "floors": [
        {
          "name": "Ground Floor",
          "rooms": [
            {
              "name": "Master Bedroom",
              "category": "bedroom",
              "x": 0,
              "y": 0,
              "w": 4.1,
              "d": 3.6
            },
            {
              "name": "Bath 1",
              "category": "bathroom",
              "x": 4.1,
              "y": 0,
              "w": 1.7,
              "d": 3.6,
              "attached_to": "Master Bedroom"
            },
            {
              "name": "Kitchen",
              "category": "kitchen",
              "x": 5.8,
              "y": 0,
              "w": 2.6,
              "d": 3.6
            },
            {
              "name": "Laundry",
              "category": "utility",
              "x": 8.4,
              "y": 0,
              "w": 2.4,
              "d": 3.6
            },
            {
              "name": "Hall",
              "category": "hallway",
              "x": 0,
              "y": 3.6,
              "w": 5.8,
              "d": 1.2
            },
            {
              "name": "Bedroom 2",
              "category": "bedroom",
              "x": 0,
              "y": 4.8,
              "w": 4.1,
              "d": 2.9
            },
            {
              "name": "Bath 2",
              "category": "bathroom",
              "x": 4.1,
              "y": 4.8,
              "w": 1.7,
              "d": 2.9,
              "attached_to": "Bedroom 2"
            },
            {
              "name": "Bath 3",
              "category": "bathroom",
              "x": 0,
              "y": 7.7,
              "w": 1.7,
              "d": 3.3,
              "attached_to": "Bedroom 3"
            },
            {
              "name": "Bedroom 3",
              "category": "bedroom",
              "x": 1.7,
              "y": 7.7,
              "w": 4.1,
              "d": 3.3
            },
            {
              "name": "Dining",
              "category": "dining",
              "x": 5.8,
              "y": 3.6,
              "w": 5,
              "d": 2.4
            },
            {
              "name": "Living",
              "category": "living",
              "x": 5.8,
              "y": 6,
              "w": 5,
              "d": 2.8
            },
            {
              "name": "Porch",
              "category": "porch",
              "x": 5.8,
              "y": 8.8,
              "w": 3.2,
              "d": 2.2
            },
            {
              "name": "Guest WC",
              "category": "bathroom",
              "x": 9,
              "y": 8.8,
              "w": 1.8,
              "d": 2.2,
              "attached_to": ""
            }
          ]
        }
      ],
      "roof": {
        "type": "flat",
        "pitchDeg": 0
      },
      "assumptions": [
        "Front (south) setback about 3.0 m for a motorbike yard, rear 1.2 m, west side 0.6 m.",
        "Flat roof with parapet and no roof terrace.",
        "Gate on the west of the frontage, with the pedestrian door beside it leading to the porch.",
        "Light grey 600 mm floor tiles and anti-slip 300 mm wet-area tiles, chosen as durable finishes.",
        "MDB and inverter in the Laundry, which has an outside wall.",
        "Dining and Living are one open space; Bedroom 3 has its door to Living or the Porch."
      ],
      "site": {
        "boundary_wall": true,
        "wall_height": 1.8,
        "gate": {
          "side": "S",
          "kind": "sliding",
          "centre": 4,
          "width": 3.6,
          "pedestrian_width": 0.9,
          "canopy": "none"
        },
        "meter_at_gate": true
      },
      "services": {
        "ac_rooms": [
          "Master Bedroom",
          "Bedroom 2",
          "Bedroom 3",
          "Living",
          "Dining"
        ],
        "solar": true,
        "mdb_room": "Laundry",
        "inverter_room": "Laundry"
      },
      "finishes": {
        "floor_tile": {
          "size_mm": 600,
          "colour": "light grey",
          "hex": "#D9D9D6"
        },
        "wet_area_tile": {
          "size_mm": 300,
          "colour": "anti-slip mid grey",
          "hex": "#9A9A97"
        }
      }
    }
  },
  {
    "id": "m2000-2",
    "name": "2000 sq ft · two storey",
    "size": "40 × 50 ft plot",
    "blurb": "4 en-suite bedrooms, open living and dining, kitchen with laundry, prayer room, family lounge, street balcony, guest WC. House 10.8 x 11.2 m, flat roof.",
    "design": {
      "attached_baths": "all",
      "reasoning": "Brief: a two-storey family house on a 12.19 x 15.24 m (40 x 50 ft) plot, street to the south. Ground floor has living, dining, kitchen with laundry, prayer room, guest bedroom with en-suite bath and a guest WC. The first floor has the master suite with a street balcony, two more en-suite bedrooms and a family lounge. The roof is flat with a parapet. I assumed a 1.0 m rear setback, 0.6 m west side and a front yard of about 3.0 m for motorbikes. The building is 10.8 x 11.2 m.\n\nSite: a 3.0 m sliding gate and a 0.9 m pedestrian door sit on the south boundary towards the east, beside the motorbike yard. The meter is at the gate. More than 1.5 m separates gate and house. The entrance is a fenda at the south-west corner that opens to the hall.\n\nGround floor: the north strip holds the guest bedroom and its bath, then the kitchen and laundry, both facing the back yard. Dining runs across the middle with an east wall outside. Living occupies the south-east, with its own south wall to the front yard, so it gets daylight and cross ventilation with the dining room. The prayer room is at the east end beside the living room, on the north-west-facing side of the plan. The west strip holds the stair, the guest WC and a 1.2 m hall that reaches the fenda.\n\nFirst floor: Bedrooms 2 and 3 sit on the north, each with an en-suite bath. The lounge is in the centre with an east window. The master bedroom is at the front with a full south outside wall; its bath is beside it and the balcony faces the street at the south-east corner. A study sits at the south-west.\n\nCirculation: the stair has the same rectangle on both floors and arrives at the hall.\n\nVentilation: every habitable room has an outside wall. Bathrooms use extract fans.\n\nStructure: a concrete frame on a 2.4 to 4.8 m grid. Bath 2 is over the guest bath and Bath 3 over the laundry. The master bath and WC are not stacked. The 7.2 m dining and lounge span needs an intermediate column or a deeper beam.",
      "name": "2-storey Maldivian family house, 40 x 50 ft plot",
      "summary": "Compact 10.8 x 11.2 m two-storey rectangular house with a corner fenda, motorbike yard in front, kitchen and laundry on the back yard, four en-suite bedrooms, street balcony and a flat parapet roof.",
      "plot": {
        "width": 12.19,
        "depth": 15.24
      },
      "offset": {
        "x": 0.6,
        "y": 1
      },
      "floors": [
        {
          "name": "Ground floor",
          "rooms": [
            {
              "name": "Guest Bedroom",
              "category": "bedroom",
              "x": 0,
              "y": 0,
              "w": 3.6,
              "d": 3.8
            },
            {
              "name": "Bath G",
              "category": "bathroom",
              "x": 3.6,
              "y": 0,
              "w": 1.8,
              "d": 3.8,
              "attached_to": "Guest Bedroom"
            },
            {
              "name": "Kitchen",
              "category": "kitchen",
              "x": 5.4,
              "y": 0,
              "w": 2.8,
              "d": 3.8
            },
            {
              "name": "Laundry",
              "category": "utility",
              "x": 8.2,
              "y": 0,
              "w": 2.6,
              "d": 3.8
            },
            {
              "name": "Stair",
              "category": "hallway",
              "x": 0,
              "y": 3.8,
              "w": 2.4,
              "d": 4
            },
            {
              "name": "Hall",
              "category": "hallway",
              "x": 2.4,
              "y": 3.8,
              "w": 1.2,
              "d": 6.2
            },
            {
              "name": "Guest WC",
              "category": "bathroom",
              "x": 0,
              "y": 7.8,
              "w": 2.4,
              "d": 2.2,
              "attached_to": ""
            },
            {
              "name": "Dining",
              "category": "dining",
              "x": 3.6,
              "y": 3.8,
              "w": 7.2,
              "d": 2.6
            },
            {
              "name": "Living",
              "category": "living",
              "x": 3.6,
              "y": 6.4,
              "w": 4.8,
              "d": 4.8
            },
            {
              "name": "Prayer",
              "category": "utility",
              "x": 8.4,
              "y": 6.4,
              "w": 2.4,
              "d": 4.8
            },
            {
              "name": "Porch",
              "category": "porch",
              "x": 0,
              "y": 10,
              "w": 3.6,
              "d": 1.2
            }
          ]
        },
        {
          "name": "First floor",
          "rooms": [
            {
              "name": "Bedroom 2",
              "category": "bedroom",
              "x": 0,
              "y": 0,
              "w": 3.6,
              "d": 3.8
            },
            {
              "name": "Bath 2",
              "category": "bathroom",
              "x": 3.6,
              "y": 0,
              "w": 1.8,
              "d": 3.8,
              "attached_to": "Bedroom 2"
            },
            {
              "name": "Bedroom 3",
              "category": "bedroom",
              "x": 5.4,
              "y": 0,
              "w": 2.8,
              "d": 3.8
            },
            {
              "name": "Bath 3",
              "category": "bathroom",
              "x": 8.2,
              "y": 0,
              "w": 2.6,
              "d": 3.8,
              "attached_to": "Bedroom 3"
            },
            {
              "name": "Stair",
              "category": "hallway",
              "x": 0,
              "y": 3.8,
              "w": 2.4,
              "d": 4
            },
            {
              "name": "Hall",
              "category": "hallway",
              "x": 2.4,
              "y": 3.8,
              "w": 1.2,
              "d": 7.4
            },
            {
              "name": "Study",
              "category": "office",
              "x": 0,
              "y": 7.8,
              "w": 2.4,
              "d": 3.4
            },
            {
              "name": "Family Lounge",
              "category": "living",
              "x": 3.6,
              "y": 3.8,
              "w": 7.2,
              "d": 2.6
            },
            {
              "name": "Master Bedroom",
              "category": "bedroom",
              "x": 3.6,
              "y": 6.4,
              "w": 4.8,
              "d": 4.8
            },
            {
              "name": "Master Bath",
              "category": "bathroom",
              "x": 8.4,
              "y": 6.4,
              "w": 2.4,
              "d": 3.4,
              "attached_to": "Master Bedroom"
            },
            {
              "name": "Balcony",
              "category": "balcony",
              "x": 8.4,
              "y": 9.8,
              "w": 2.4,
              "d": 1.4
            }
          ]
        }
      ],
      "roof": {
        "type": "flat",
        "pitchDeg": 0
      },
      "assumptions": [
        "Front yard of about 3.0 m for motorbikes",
        "Building 10.8 x 11.2 m placed 0.6 m from the west boundary and 1.0 m from the rear",
        "Prayer room on the east wall beside the living room",
        "Master bath and study are not stacked over wet areas",
        "Finishes chosen by me: 600 mm light grey floor tile, 300 mm dark grey anti-slip tile in wet areas"
      ],
      "site": {
        "boundary_wall": true,
        "wall_height": 1.8,
        "meter_at_gate": true,
        "gate": {
          "side": "S",
          "kind": "sliding",
          "width": 3,
          "centre": 8.5,
          "pedestrian_width": 0.9,
          "canopy": "flat"
        }
      },
      "services": {
        "ac_rooms": [
          "Guest Bedroom",
          "Bedroom 2",
          "Bedroom 3",
          "Master Bedroom",
          "Living",
          "Family Lounge"
        ],
        "mdb_room": "Laundry",
        "inverter_room": "Laundry",
        "solar": true
      },
      "finishes": {
        "floor_tile": {
          "size_mm": 600,
          "colour": "light grey",
          "hex": "#D9D9D6"
        },
        "wet_area_tile": {
          "size_mm": 300,
          "colour": "dark grey anti-slip",
          "hex": "#8A8D8F"
        }
      }
    }
  },
  {
    "id": "m3000-1",
    "name": "3000 sq ft · single storey",
    "size": "50 × 60 ft plot",
    "blurb": "4 en-suite bedrooms, open living and dining, kitchen with laundry, prayer room, guest WC. House 14.0 x 12.0 m, flat roof.",
    "design": {
      "attached_baths": "all",
      "reasoning": "Brief: a single-storey, four-bedroom house. Every bedroom has its own en-suite bathroom, entered only from the bedroom. It also has a prayer room, a kitchen with a laundry beside it, open living and dining, a front porch (fenda), a small guest WC, a flat concrete roof with parapet, a 1.8 m boundary wall with a sliding gate and a pedestrian door, and one car parked in the front yard. I assumed the 15.24 × 18.29 m plot with the street to the south, a master bedroom larger than the others, light grey 600 mm floor tile and solar panels on the roof.\n\nSite: the building is 14.0 × 12.0 m. It sits 0.6 m from the west boundary and 1.2 m from the north boundary. That leaves about 0.64 m on the east and about 5.1 m at the front. The front yard holds the car on the west side and the entrance path to the porch on the east side. The sliding gate and pedestrian door are on the south wall, with the meter and bin area by the gate.\n\nZoning: the north band is the private and service zone. It holds the Master Bedroom, Bedroom 2, Bedroom 3 and the Kitchen, with the Laundry behind it on the east wall. Each en-suite bathroom lies directly south of its bedroom. A 1.2 m hall runs the full width at the centre. The street band starts with Bedroom 4 and its bath at the south-west, then the Prayer room, then the Living room, which now runs the full 4.6 m depth of the band. Living therefore has its own south outside wall. To its east are the Dining room, with an east outside wall, and the Porch with the Guest WC at the south-east corner.\n\nCirculation: visitors enter from the porch into the living room and reach the hall, which serves every room. There is no stair.\n\nVentilation: every habitable room has an outside wall. The bedrooms and kitchen face north or east, and the living, prayer and bedroom 4 face south. The dining room faces east. Cross ventilation runs through the hall and between the north and south façades. Bathrooms and the WC are extracted by fan.\n\nStructure and wet areas: the grid spans are 3.0–4.6 m. The baths, kitchen, laundry and WC are grouped, so the plumbing runs are short. The roof is flat concrete with a parapet.",
      "name": "4-bed en-suite family house, flat roof, Maldives",
      "summary": "Single-storey 14.0 × 12.0 m rectangular house on a 50 × 60 ft plot. Three en-suite bedrooms, the kitchen and the laundry are on the north. The fourth en-suite bedroom, the prayer room, the living room, the dining room, the porch and the guest WC are on the street side. The car parks in the front yard.",
      "plot": {
        "width": 15.24,
        "depth": 18.29
      },
      "offset": {
        "x": 0.6,
        "y": 1.2
      },
      "floors": [
        {
          "name": "Ground Floor",
          "rooms": [
            {
              "name": "Master Bedroom",
              "category": "bedroom",
              "x": 0,
              "y": 0,
              "w": 4,
              "d": 4
            },
            {
              "name": "Bedroom 2",
              "category": "bedroom",
              "x": 4,
              "y": 0,
              "w": 3.3,
              "d": 4
            },
            {
              "name": "Bedroom 3",
              "category": "bedroom",
              "x": 7.3,
              "y": 0,
              "w": 3.3,
              "d": 4
            },
            {
              "name": "Kitchen",
              "category": "kitchen",
              "x": 10.6,
              "y": 0,
              "w": 3.4,
              "d": 4
            },
            {
              "name": "Bath 1",
              "category": "bathroom",
              "x": 0,
              "y": 4,
              "w": 2,
              "d": 2.2,
              "attached_to": "Master Bedroom"
            },
            {
              "name": "Hall 1",
              "category": "hallway",
              "x": 2,
              "y": 4,
              "w": 2,
              "d": 2.2
            },
            {
              "name": "Bath 2",
              "category": "bathroom",
              "x": 4,
              "y": 4,
              "w": 2,
              "d": 2.2,
              "attached_to": "Bedroom 2"
            },
            {
              "name": "Hall 2",
              "category": "hallway",
              "x": 6,
              "y": 4,
              "w": 2.6,
              "d": 2.2
            },
            {
              "name": "Bath 3",
              "category": "bathroom",
              "x": 8.6,
              "y": 4,
              "w": 2,
              "d": 2.2,
              "attached_to": "Bedroom 3"
            },
            {
              "name": "Hall 3",
              "category": "hallway",
              "x": 10.6,
              "y": 4,
              "w": 1.4,
              "d": 2.2
            },
            {
              "name": "Laundry",
              "category": "utility",
              "x": 12,
              "y": 4,
              "w": 2,
              "d": 2.2
            },
            {
              "name": "Hall",
              "category": "hallway",
              "x": 0,
              "y": 6.2,
              "w": 14,
              "d": 1.2
            },
            {
              "name": "Bedroom 4",
              "category": "bedroom",
              "x": 0,
              "y": 7.4,
              "w": 3.4,
              "d": 4.6
            },
            {
              "name": "Bath 4",
              "category": "bathroom",
              "x": 3.4,
              "y": 7.4,
              "w": 2,
              "d": 2.2,
              "attached_to": "Bedroom 4"
            },
            {
              "name": "Prayer",
              "category": "office",
              "x": 3.4,
              "y": 9.6,
              "w": 2,
              "d": 2.4
            },
            {
              "name": "Living",
              "category": "living",
              "x": 5.4,
              "y": 7.4,
              "w": 4.4,
              "d": 4.6
            },
            {
              "name": "Dining",
              "category": "dining",
              "x": 9.8,
              "y": 7.4,
              "w": 4.2,
              "d": 2.4
            },
            {
              "name": "Porch",
              "category": "porch",
              "x": 9.8,
              "y": 9.8,
              "w": 2.6,
              "d": 2.2
            },
            {
              "name": "Guest WC",
              "category": "bathroom",
              "x": 12.4,
              "y": 9.8,
              "w": 1.6,
              "d": 2.2,
              "attached_to": ""
            }
          ]
        }
      ],
      "roof": {
        "type": "flat",
        "pitchDeg": 0
      },
      "assumptions": [
        "Plot 15.24 × 18.29 m, street on the south",
        "The car parks on the west side of the front yard and the entrance path runs to the porch on the east",
        "The Prayer room is at the south-west and is not exactly oriented to the Qibla",
        "Solar PV is assumed on the flat roof",
        "No separate Store: the MDB and inverter go in the Laundry",
        "Finishes chosen by me: light grey 600 mm floor tile and 300 mm anti-slip tile in wet areas",
        "The Guest WC is a common WC with no attached bedroom and is entered from the Porch"
      ],
      "site": {
        "boundary_wall": true,
        "wall_height": 1.8,
        "gate": {
          "side": "S",
          "kind": "sliding",
          "width": 3.4,
          "centre": 3,
          "pedestrian_width": 0.9,
          "canopy": "none"
        },
        "meter_at_gate": true
      },
      "services": {
        "ac_rooms": [
          "Master Bedroom",
          "Bedroom 2",
          "Bedroom 3",
          "Bedroom 4",
          "Living",
          "Dining"
        ],
        "mdb_room": "Laundry",
        "inverter_room": "Laundry",
        "solar": true
      },
      "finishes": {
        "floor_tile": {
          "size_mm": 600,
          "colour": "light grey",
          "hex": "#D9D9D6"
        },
        "wet_area_tile": {
          "size_mm": 300,
          "colour": "dark grey anti-slip",
          "hex": "#8A8D8F"
        }
      }
    }
  },
  {
    "id": "m3000-2",
    "name": "3000 sq ft · two storey",
    "size": "50 × 60 ft plot",
    "blurb": "5 en-suite bedrooms, open living and dining, kitchen with laundry, prayer room, family lounge, street balcony, guest WC. House 13.8 x 12.0 m, flat roof.",
    "design": {
      "attached_baths": "all",
      "reasoning": "Brief and assumptions: a two-storey house on a 15.24 × 18.29 m plot (50 × 60 ft) with a flat concrete roof and parapet. The ground floor has living, dining, kitchen, laundry, store, prayer room, a guest bedroom with en-suite and a guest WC. The first floor has the master suite with walk-in wardrobe and street balcony, three more en-suite bedrooms and a family lounge. I assumed a study on the ground floor. The store takes the MDB and inverter, and finishes are my choice.\n\nSite: the building is 13.8 × 12.0 m, set 0.7 m from the west boundary and 1.2 m from the north. That leaves about 5.1 m at the front for one car, the sliding gate with its pedestrian door, the garbage point and a path to the porch. The entrance faces the street on the south.\n\nGround floor: the kitchen and laundry sit on the north wall and open to the back yard. The dining and living rooms are stacked in one open 4.8 m wide zone on the west, with the hall beside them. The prayer room is at the north of the hall. The guest bedroom and its bath are at the north-east. The stair, guest WC and store sit in the middle of the east side, and the study is at the south-east.\n\nFirst floor: the 3.0 m hall runs the full depth. The master bedroom is at the south-west with the balcony to the street. Its bath is entered only from the bedroom, and the wardrobe opens from the bedroom and the hall. Bedroom 2 is at the north-west, Bedroom 4 at the north-east and Bedroom 3 at the south-east. The lounge sits beside the stair.\n\nCirculation: the stair has the same rectangle on both floors and arrives at the hall and lounge.\n\nVentilation: every habitable room has an outside wall, and the living areas have windows on two sides.\n\nWet areas and structure: Bath 2 sits over the kitchen, Bath 4 over the guest bath. Bath 3 and the master bath are off the stack and need short drain runs. The grid is 4.8, 3.0 and 3.6 m. The 6.0 m study span needs an intermediate beam or column. The prayer room is on the north, not at 300°.",
      "name": "4-bed modern family house, two storeys, Maldives",
      "summary": "A 13.8 × 12.0 m two-storey rectangular house on a 50 × 60 ft plot. It has a central hall and stair, a kitchen and laundry facing the back yard, and a front porch. Four en-suite bedrooms, a guest suite, a family lounge and a flat parapet roof complete the plan. The car parks in the front yard.",
      "plot": {
        "width": 15.24,
        "depth": 18.29
      },
      "offset": {
        "x": 0.7,
        "y": 1.2
      },
      "floors": [
        {
          "name": "Ground Floor",
          "rooms": [
            {
              "name": "Kitchen",
              "category": "kitchen",
              "x": 0,
              "y": 0,
              "w": 3,
              "d": 3.6
            },
            {
              "name": "Laundry",
              "category": "utility",
              "x": 3,
              "y": 0,
              "w": 1.8,
              "d": 3.6
            },
            {
              "name": "Prayer",
              "category": "utility",
              "x": 4.8,
              "y": 0,
              "w": 3,
              "d": 3.6
            },
            {
              "name": "Guest Bedroom",
              "category": "bedroom",
              "x": 7.8,
              "y": 0,
              "w": 4.2,
              "d": 3.6
            },
            {
              "name": "Guest Bath",
              "category": "bathroom",
              "x": 12,
              "y": 0,
              "w": 1.8,
              "d": 3.6,
              "attached_to": "Guest Bedroom"
            },
            {
              "name": "Dining",
              "category": "dining",
              "x": 0,
              "y": 3.6,
              "w": 4.8,
              "d": 4.2
            },
            {
              "name": "Hall",
              "category": "hallway",
              "x": 4.8,
              "y": 3.6,
              "w": 3,
              "d": 6.6
            },
            {
              "name": "Stair",
              "category": "hallway",
              "x": 7.8,
              "y": 3.6,
              "w": 2.4,
              "d": 4.2
            },
            {
              "name": "Guest WC",
              "category": "bathroom",
              "x": 10.2,
              "y": 3.6,
              "w": 3.6,
              "d": 2.4,
              "attached_to": ""
            },
            {
              "name": "Store",
              "category": "utility",
              "x": 10.2,
              "y": 6,
              "w": 3.6,
              "d": 1.8
            },
            {
              "name": "Living",
              "category": "living",
              "x": 0,
              "y": 7.8,
              "w": 4.8,
              "d": 4.2
            },
            {
              "name": "Porch",
              "category": "porch",
              "x": 4.8,
              "y": 10.2,
              "w": 3,
              "d": 1.8
            },
            {
              "name": "Study",
              "category": "office",
              "x": 7.8,
              "y": 7.8,
              "w": 6,
              "d": 4.2
            }
          ]
        },
        {
          "name": "First Floor",
          "rooms": [
            {
              "name": "Bath 2",
              "category": "bathroom",
              "x": 0,
              "y": 0,
              "w": 1.8,
              "d": 3.6,
              "attached_to": "Bedroom 2"
            },
            {
              "name": "Bedroom 2",
              "category": "bedroom",
              "x": 1.8,
              "y": 0,
              "w": 3,
              "d": 3.6
            },
            {
              "name": "Upper Hall",
              "category": "hallway",
              "x": 4.8,
              "y": 0,
              "w": 3,
              "d": 10.2
            },
            {
              "name": "Bedroom 4",
              "category": "bedroom",
              "x": 7.8,
              "y": 0,
              "w": 4.2,
              "d": 3.6
            },
            {
              "name": "Bath 4",
              "category": "bathroom",
              "x": 12,
              "y": 0,
              "w": 1.8,
              "d": 3.6,
              "attached_to": "Bedroom 4"
            },
            {
              "name": "Master Bath",
              "category": "bathroom",
              "x": 0,
              "y": 3.6,
              "w": 2.4,
              "d": 3,
              "attached_to": "Master Bedroom"
            },
            {
              "name": "Walk-in Wardrobe",
              "category": "utility",
              "x": 2.4,
              "y": 3.6,
              "w": 2.4,
              "d": 3
            },
            {
              "name": "Stair",
              "category": "hallway",
              "x": 7.8,
              "y": 3.6,
              "w": 2.4,
              "d": 4.2
            },
            {
              "name": "Lounge",
              "category": "living",
              "x": 10.2,
              "y": 3.6,
              "w": 3.6,
              "d": 4.2
            },
            {
              "name": "Master Bedroom",
              "category": "bedroom",
              "x": 0,
              "y": 6.6,
              "w": 4.8,
              "d": 3.6
            },
            {
              "name": "Bedroom 3",
              "category": "bedroom",
              "x": 7.8,
              "y": 7.8,
              "w": 4.2,
              "d": 4.2
            },
            {
              "name": "Bath 3",
              "category": "bathroom",
              "x": 12,
              "y": 7.8,
              "w": 1.8,
              "d": 4.2,
              "attached_to": "Bedroom 3"
            },
            {
              "name": "Balcony",
              "category": "balcony",
              "x": 0,
              "y": 10.2,
              "w": 7.8,
              "d": 1.8
            }
          ]
        }
      ],
      "roof": {
        "type": "flat",
        "pitchDeg": 0
      },
      "assumptions": [
        "Building 13.8 × 12.0 m, set 0.7 m from the west boundary and 1.2 m from the north boundary.",
        "Ground-floor study added to use the south-east corner.",
        "Prayer room sits at the north of the hall and is not oriented to the Qibla (300°).",
        "Flat roof with parapet; no roof terrace access.",
        "Tiles chosen for durability: 600 mm light grey floors, 300 mm anti-slip grey in wet areas.",
        "Solar panels assumed on the flat roof.",
        "Bedroom 2 is 3.0 × 3.6 m (10.8 m²), a single or small double; the other bedrooms are larger."
      ],
      "site": {
        "boundary_wall": true,
        "wall_height": 1.8,
        "meter_at_gate": true,
        "gate": {
          "side": "S",
          "kind": "sliding",
          "width": 3.2,
          "centre": 3.4,
          "pedestrian_width": 0.9,
          "canopy": "none"
        }
      },
      "services": {
        "ac_rooms": [
          "Guest Bedroom",
          "Master Bedroom",
          "Bedroom 2",
          "Bedroom 3",
          "Bedroom 4",
          "Living",
          "Lounge"
        ],
        "mdb_room": "Store",
        "inverter_room": "Store",
        "solar": true
      },
      "finishes": {
        "floor_tile": {
          "size_mm": 600,
          "colour": "light grey",
          "hex": "#D9D9D6"
        },
        "wet_area_tile": {
          "size_mm": 300,
          "colour": "anti-slip mid grey",
          "hex": "#8E9196"
        }
      }
    }
  }
];
