import { relations } from 'drizzle-orm';
import {
  circles,
  companies,
  companyTags,
  contactMethods,
  importantDates,
  noteMentions,
  notes,
  people,
  personTags,
  positions,
  relationships,
  reminders,
  tags,
  talkingPoints,
  touchPeople,
  touches,
} from './people.js';

/** For `db.query.*.findMany({ with: … })`. Foreign keys live in people.ts. */
export const peopleRelations = relations(people, ({ one, many }) => ({
  circle: one(circles, { fields: [people.circleId], references: [circles.id] }),
  introducedBy: one(people, {
    fields: [people.introducedById],
    references: [people.id],
    relationName: 'introducedBy',
  }),
  introduced: many(people, { relationName: 'introducedBy' }),
  contactMethods: many(contactMethods),
  positions: many(positions),
  importantDates: many(importantDates),
  talkingPoints: many(talkingPoints),
  reminders: many(reminders),
  tags: many(personTags),
  touches: many(touchPeople),
  relationships: many(relationships, { relationName: 'relFrom' }),
  relationshipsTo: many(relationships, { relationName: 'relTo' }),
}));

export const circlesRelations = relations(circles, ({ many }) => ({ people: many(people) }));

export const companiesRelations = relations(companies, ({ many }) => ({
  positions: many(positions),
  tags: many(companyTags),
  notes: many(notes),
}));

export const contactMethodsRelations = relations(contactMethods, ({ one }) => ({
  person: one(people, { fields: [contactMethods.personId], references: [people.id] }),
}));

export const positionsRelations = relations(positions, ({ one }) => ({
  person: one(people, { fields: [positions.personId], references: [people.id] }),
  company: one(companies, { fields: [positions.companyId], references: [companies.id] }),
}));

export const relationshipsRelations = relations(relationships, ({ one }) => ({
  person: one(people, {
    fields: [relationships.personId],
    references: [people.id],
    relationName: 'relFrom',
  }),
  relatedPerson: one(people, {
    fields: [relationships.relatedPersonId],
    references: [people.id],
    relationName: 'relTo',
  }),
}));

export const importantDatesRelations = relations(importantDates, ({ one }) => ({
  person: one(people, { fields: [importantDates.personId], references: [people.id] }),
}));

export const touchesRelations = relations(touches, ({ many }) => ({
  people: many(touchPeople),
  notes: many(notes),
}));

export const touchPeopleRelations = relations(touchPeople, ({ one }) => ({
  touch: one(touches, { fields: [touchPeople.touchId], references: [touches.id] }),
  person: one(people, { fields: [touchPeople.personId], references: [people.id] }),
}));

export const notesRelations = relations(notes, ({ one, many }) => ({
  person: one(people, { fields: [notes.personId], references: [people.id] }),
  company: one(companies, { fields: [notes.companyId], references: [companies.id] }),
  touch: one(touches, { fields: [notes.touchId], references: [touches.id] }),
  mentions: many(noteMentions),
}));

export const noteMentionsRelations = relations(noteMentions, ({ one }) => ({
  note: one(notes, { fields: [noteMentions.noteId], references: [notes.id] }),
  person: one(people, { fields: [noteMentions.personId], references: [people.id] }),
  company: one(companies, { fields: [noteMentions.companyId], references: [companies.id] }),
}));

export const talkingPointsRelations = relations(talkingPoints, ({ one }) => ({
  person: one(people, { fields: [talkingPoints.personId], references: [people.id] }),
}));

export const remindersRelations = relations(reminders, ({ one }) => ({
  person: one(people, { fields: [reminders.personId], references: [people.id] }),
  company: one(companies, { fields: [reminders.companyId], references: [companies.id] }),
}));

export const tagsRelations = relations(tags, ({ many }) => ({
  people: many(personTags),
  companies: many(companyTags),
}));

export const personTagsRelations = relations(personTags, ({ one }) => ({
  person: one(people, { fields: [personTags.personId], references: [people.id] }),
  tag: one(tags, { fields: [personTags.tagId], references: [tags.id] }),
}));

export const companyTagsRelations = relations(companyTags, ({ one }) => ({
  company: one(companies, { fields: [companyTags.companyId], references: [companies.id] }),
  tag: one(tags, { fields: [companyTags.tagId], references: [tags.id] }),
}));
