// Fixtures. Catálogo: 20 nombres e ids reales del usuario. description/ordering: NO proporcionados aún => null (pendiente).
// Death Moon y Acropolis (tags): respuestas reales del usuario. Ratings marcados FIXTURE no están verificados.
import { parseCatalog, parseLevelTags } from '../lib.ts';
export const CATALOG_JSON = { Count: 20, value: [
  {id:1,name:'Cube'},{id:2,name:'Ship'},{id:3,name:'Ball'},{id:4,name:'UFO'},{id:5,name:'Wave'},{id:6,name:'Robot'},
  {id:7,name:'Spider'},{id:20,name:'Swing'},{id:8,name:'Nerve Control'},{id:9,name:'Memory'},{id:10,name:'Learny'},
  {id:11,name:'Duals'},{id:12,name:'Chokepoints'},{id:13,name:'High CPS'},{id:14,name:'Timings'},{id:15,name:'Flow'},
  {id:16,name:'Overall'},{id:17,name:'Gimmicky'},{id:18,name:'Fast-Paced'},{id:19,name:'Slow-Paced'}]};
export const CATALOG = parseCatalog(CATALOG_JSON).tags;
export const DEATH_MOON_JSON = { id:'uuid', levelId:8660411, rating:3.8175438596491227, defaultRating:null,
  Meta:{ id:8660411, name:'Death Moon', description:'Song by SHK.', difficulty:'easy', showcase:'_i1X9uFYxVE' } };
export const ACROPOLIS_TAGS_JSON = { Count:12, value:[{tagId:14,ReactCount:683,HasVoted:false},{tagId:19,ReactCount:624,HasVoted:false},
  {tagId:1,ReactCount:453,HasVoted:false},{tagId:12,ReactCount:304,HasVoted:false},{tagId:8,ReactCount:256,HasVoted:false},
  {tagId:2,ReactCount:184,HasVoted:false},{tagId:3,ReactCount:130,HasVoted:false},{tagId:4,ReactCount:87,HasVoted:false},
  {tagId:16,ReactCount:51,HasVoted:false},{tagId:10,ReactCount:47,HasVoted:false},{tagId:5,ReactCount:37,HasVoted:false},
  {tagId:17,ReactCount:20,HasVoted:false}]};
export const ACROPOLIS_TAGS = parseLevelTags(ACROPOLIS_TAGS_JSON);
// FIXTURE: rating de prueba para Acropolis (no verificado)
export const ACROPOLIS_JSON = { levelId:5155022, rating:9.6, Meta:{ name:'Acropolis', description:'FIXTURE', difficulty:'insane', showcase:'FIX' } };
export const NO_TAGS = parseLevelTags({ Count:0, value:[] });
