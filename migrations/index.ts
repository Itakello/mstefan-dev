import * as migration_20260917_195926_initial from './20260917_195926_initial';
import * as migration_20260928_212105_career from './20260928_212105_career';
import * as migration_20260929_081759_career_branch_graph from './20260929_081759_career_branch_graph';
import * as migration_20260929_160549_career_ongoing from './20260929_160549_career_ongoing';
import * as migration_20260929_205504_career_photo from './20260929_205504_career_photo';
import * as migration_20260929_220029_career_documents from './20260929_220029_career_documents';
import * as migration_20261007_211914_password_reset_throttle from './20261007_211914_password_reset_throttle';
import * as migration_20261011_132233_shared_career_media from './20261011_132233_shared_career_media';
import * as migration_20261012_224409_experience_metadata from './20261012_224409_experience_metadata';
import * as migration_20261222_160515_portfolio from './20261222_160515_portfolio';
import * as migration_20261222_161014_project_experience from './20261222_161014_project_experience';

export const migrations = [
  {
    up: migration_20260917_195926_initial.up,
    down: migration_20260917_195926_initial.down,
    name: '20260917_195926_initial',
  },
  {
    up: migration_20260928_212105_career.up,
    down: migration_20260928_212105_career.down,
    name: '20260928_212105_career',
  },
  {
    up: migration_20260929_081759_career_branch_graph.up,
    down: migration_20260929_081759_career_branch_graph.down,
    name: '20260929_081759_career_branch_graph',
  },
  {
    up: migration_20260929_160549_career_ongoing.up,
    down: migration_20260929_160549_career_ongoing.down,
    name: '20260929_160549_career_ongoing',
  },
  {
    up: migration_20260929_205504_career_photo.up,
    down: migration_20260929_205504_career_photo.down,
    name: '20260929_205504_career_photo',
  },
  {
    up: migration_20260929_220029_career_documents.up,
    down: migration_20260929_220029_career_documents.down,
    name: '20260929_220029_career_documents',
  },
  {
    up: migration_20261007_211914_password_reset_throttle.up,
    down: migration_20261007_211914_password_reset_throttle.down,
    name: '20261007_211914_password_reset_throttle',
  },
  {
    up: migration_20261011_132233_shared_career_media.up,
    down: migration_20261011_132233_shared_career_media.down,
    name: '20261011_132233_shared_career_media',
  },
  {
    up: migration_20261012_224409_experience_metadata.up,
    down: migration_20261012_224409_experience_metadata.down,
    name: '20261012_224409_experience_metadata',
  },
  {
    up: migration_20261222_160515_portfolio.up,
    down: migration_20261222_160515_portfolio.down,
    name: '20261222_160515_portfolio',
  },
  {
    up: migration_20261222_161014_project_experience.up,
    down: migration_20261222_161014_project_experience.down,
    name: '20261222_161014_project_experience'
  },
];
