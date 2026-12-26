ALTER TABLE offerings ADD COLUMN exam_at DATETIME, ADD COLUMN exam_room VARCHAR(60);
ALTER TABLE periods ADD COLUMN admit_cards_released BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE halls ADD COLUMN seats INT UNSIGNED NOT NULL DEFAULT 0;
ALTER TABLE students ADD COLUMN room VARCHAR(20);

CREATE TABLE routine_slots (
  id INT AUTO_INCREMENT PRIMARY KEY,
  offering_id INT NOT NULL,
  day ENUM('Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday') NOT NULL,
  starts TIME NOT NULL,
  ends TIME NOT NULL,
  room VARCHAR(60) NOT NULL,
  CHECK (ends > starts),
  FOREIGN KEY (offering_id) REFERENCES offerings(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE course_materials (
  id INT AUTO_INCREMENT PRIMARY KEY,
  offering_id INT NOT NULL,
  title VARCHAR(160) NOT NULL,
  url VARCHAR(500) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (offering_id) REFERENCES offerings(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE seat_applications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  hall_id INT NOT NULL,
  family_income DECIMAL(12,2) NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  status ENUM('pending','allotted','rejected') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(user_id),
  FOREIGN KEY (hall_id) REFERENCES halls(id)
) ENGINE=InnoDB;

CREATE TABLE document_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  kind ENUM('Transcript','Mark sheet','Testimonial','Degree certificate') NOT NULL,
  purpose VARCHAR(300) NOT NULL,
  status ENUM('pending','ready','delivered','rejected') NOT NULL DEFAULT 'pending',
  note VARCHAR(300),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(user_id)
) ENGINE=InnoDB;
