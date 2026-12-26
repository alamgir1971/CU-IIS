-- Outcome-based (OBE) results. A programme is either ordinary or outcome-based.
-- The six rules are used only by outcome-based programmes; all but third_gap are percentages.
ALTER TABLE programmes
  ADD COLUMN scheme ENUM('ordinary','obe') NOT NULL DEFAULT 'ordinary',
  ADD COLUMN third_gap DECIMAL(5,2) NOT NULL DEFAULT 10,
  ADD COLUMN formative_pass DECIMAL(5,2) NOT NULL DEFAULT 40,
  ADD COLUMN summative_pass DECIMAL(5,2) NOT NULL DEFAULT 40,
  ADD COLUMN clo_formative DECIMAL(5,2) NOT NULL DEFAULT 40,
  ADD COLUMN clo_attain DECIMAL(5,2) NOT NULL DEFAULT 50,
  ADD COLUMN clo_class DECIMAL(5,2) NOT NULL DEFAULT 60;

ALTER TABLE offerings
  ADD COLUMN obe_kind ENUM('theory','practical') NOT NULL DEFAULT 'theory',
  ADD COLUMN clo_count TINYINT UNSIGNED NOT NULL DEFAULT 3,
  ADD COLUMN examiner1_id INT,
  ADD COLUMN examiner2_id INT,
  ADD COLUMN examiner3_id INT,
  ADD FOREIGN KEY (examiner1_id) REFERENCES teachers(user_id),
  ADD FOREIGN KEY (examiner2_id) REFERENCES teachers(user_id),
  ADD FOREIGN KEY (examiner3_id) REFERENCES teachers(user_id);

-- One row for each thing that carries marks: attendance, a class test, or one part of an exam question.
CREATE TABLE obe_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  offering_id INT NOT NULL,
  slot VARCHAR(10) NOT NULL,
  part ENUM('formative','summative') NOT NULL,
  question TINYINT UNSIGNED,
  -- An "or" version of the question. A student answers one version.
  alternative BOOLEAN NOT NULL DEFAULT FALSE,
  label VARCHAR(30) NOT NULL,
  covers VARCHAR(200),
  max_marks DECIMAL(5,2) NOT NULL CHECK (max_marks > 0),
  clo TINYINT UNSIGNED,
  sort SMALLINT UNSIGNED NOT NULL,
  UNIQUE (offering_id, slot),
  FOREIGN KEY (offering_id) REFERENCES offerings(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- A script has only a code until every script of the course is marked. Decoding then links it to a student.
CREATE TABLE obe_scripts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  offering_id INT NOT NULL,
  code VARCHAR(12) NOT NULL,
  registration_id INT UNIQUE,
  UNIQUE (offering_id, code),
  FOREIGN KEY (offering_id) REFERENCES offerings(id) ON DELETE CASCADE,
  FOREIGN KEY (registration_id) REFERENCES registrations(id)
) ENGINE=InnoDB;

CREATE TABLE obe_script_marks (
  script_id INT NOT NULL,
  examiner TINYINT UNSIGNED NOT NULL,
  item_id INT NOT NULL,
  marks DECIMAL(5,2) NOT NULL,
  PRIMARY KEY (script_id, examiner, item_id),
  FOREIGN KEY (script_id) REFERENCES obe_scripts(id) ON DELETE CASCADE,
  FOREIGN KEY (item_id) REFERENCES obe_items(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Marks entered by student ID: formative marks, and the summative marks of practical courses.
CREATE TABLE obe_marks (
  registration_id INT NOT NULL,
  item_id INT NOT NULL,
  marks DECIMAL(5,2) NOT NULL,
  PRIMARY KEY (registration_id, item_id),
  FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE,
  FOREIGN KEY (item_id) REFERENCES obe_items(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- A row here means the sheet is submitted and locked. Sheet 0 is the course teacher's, 1 to 3 are the examiners'.
CREATE TABLE obe_sheets (
  offering_id INT NOT NULL,
  sheet TINYINT UNSIGNED NOT NULL,
  submitted_by INT NOT NULL,
  submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (offering_id, sheet),
  FOREIGN KEY (offering_id) REFERENCES offerings(id) ON DELETE CASCADE,
  FOREIGN KEY (submitted_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Names printed under the tabulation sheet. Members and tabulators are one name per line.
CREATE TABLE exam_committees (
  programme_id INT NOT NULL,
  term TINYINT UNSIGNED NOT NULL,
  period_id INT NOT NULL,
  chairman VARCHAR(120),
  members VARCHAR(1000),
  tabulators VARCHAR(1000),
  PRIMARY KEY (programme_id, term, period_id),
  FOREIGN KEY (programme_id) REFERENCES programmes(id),
  FOREIGN KEY (period_id) REFERENCES periods(id)
) ENGINE=InnoDB;
