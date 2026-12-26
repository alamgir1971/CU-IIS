-- CU Institutional Information System: MySQL 8 / MariaDB 10.6+

CREATE TABLE faculties (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE departments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  faculty_id INT NOT NULL,
  name VARCHAR(150) NOT NULL UNIQUE,
  FOREIGN KEY (faculty_id) REFERENCES faculties(id)
) ENGINE=InnoDB;

CREATE TABLE halls (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE
) ENGINE=InnoDB;

-- A programme is taught in years or in semesters. "Term" below means either one.
CREATE TABLE programmes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  department_id INT NOT NULL,
  name VARCHAR(150) NOT NULL UNIQUE,
  term_label ENUM('Year','Semester') NOT NULL,
  total_terms TINYINT UNSIGNED NOT NULL CHECK (total_terms BETWEEN 1 AND 12),
  promotion_gpa DECIMAL(3,2) NOT NULL DEFAULT 1.75,
  degree_cgpa DECIMAL(3,2) NOT NULL DEFAULT 2.25,
  FOREIGN KEY (department_id) REFERENCES departments(id)
) ENGINE=InnoDB;

CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  login_id VARCHAR(20) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  role ENUM('admin','teacher','student') NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  token_version INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE teachers (
  user_id INT PRIMARY KEY,
  department_id INT NOT NULL,
  name VARCHAR(120) NOT NULL,
  designation VARCHAR(60) NOT NULL,
  phone VARCHAR(20),
  email VARCHAR(120),
  address VARCHAR(255),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (department_id) REFERENCES departments(id)
) ENGINE=InnoDB;

CREATE TABLE students (
  user_id INT PRIMARY KEY,
  programme_id INT NOT NULL,
  session VARCHAR(9) NOT NULL,
  name VARCHAR(120) NOT NULL,
  current_term TINYINT UNSIGNED NOT NULL DEFAULT 1,
  status ENUM('active','graduated','dropped') NOT NULL DEFAULT 'active',
  advisor_id INT,
  hall_id INT,
  residency ENUM('attached','resident') NOT NULL DEFAULT 'attached',
  father_name VARCHAR(120),
  mother_name VARCHAR(120),
  date_of_birth DATE,
  blood_group VARCHAR(3),
  phone VARCHAR(20),
  guardian_phone VARCHAR(20),
  email VARCHAR(120),
  address VARCHAR(255),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (programme_id) REFERENCES programmes(id),
  FOREIGN KEY (advisor_id) REFERENCES teachers(user_id),
  FOREIGN KEY (hall_id) REFERENCES halls(id)
) ENGINE=InnoDB;

CREATE TABLE courses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  programme_id INT NOT NULL,
  term TINYINT UNSIGNED NOT NULL,
  code VARCHAR(20) NOT NULL,
  title VARCHAR(160) NOT NULL,
  credit DECIMAL(4,2) NOT NULL CHECK (credit > 0),
  ca_max DECIMAL(5,2) NOT NULL,
  exam_max DECIMAL(5,2) NOT NULL,
  compulsory BOOLEAN NOT NULL DEFAULT TRUE,
  -- Some ordinances leave sessional and viva-voce out of the yearly GPA but count them in the CGPA.
  in_term_gpa BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (programme_id, code),
  CHECK (ca_max >= 0 AND exam_max >= 0 AND ca_max + exam_max > 0),
  FOREIGN KEY (programme_id) REFERENCES programmes(id)
) ENGINE=InnoDB;

CREATE TABLE periods (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(60) NOT NULL UNIQUE,
  is_current BOOLEAN NOT NULL DEFAULT FALSE,
  registration_open BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB;

CREATE TABLE offerings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  course_id INT NOT NULL,
  period_id INT NOT NULL,
  teacher_id INT NOT NULL,
  status ENUM('open','submitted','published') NOT NULL DEFAULT 'open',
  UNIQUE (course_id, period_id),
  FOREIGN KEY (course_id) REFERENCES courses(id),
  FOREIGN KEY (period_id) REFERENCES periods(id),
  FOREIGN KEY (teacher_id) REFERENCES teachers(user_id)
) ENGINE=InnoDB;

CREATE TABLE registrations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  offering_id INT NOT NULL,
  kind ENUM('regular','retake','improvement') NOT NULL DEFAULT 'regular',
  status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  attendance_pct DECIMAL(5,2),
  ca_marks DECIMAL(5,2),
  exam_marks DECIMAL(5,2),
  absent BOOLEAN NOT NULL DEFAULT FALSE,
  letter VARCHAR(2),
  point DECIMAL(3,2),
  UNIQUE (student_id, offering_id),
  FOREIGN KEY (student_id) REFERENCES students(user_id),
  FOREIGN KEY (offering_id) REFERENCES offerings(id)
) ENGINE=InnoDB;

CREATE TABLE dues (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  title VARCHAR(120) NOT NULL,
  amount DECIMAL(10,2) NOT NULL CHECK (amount > 0),
  due_date DATE,
  paid_at DATETIME,
  receipt_no VARCHAR(60),
  UNIQUE (student_id, title),
  FOREIGN KEY (student_id) REFERENCES students(user_id)
) ENGINE=InnoDB;

CREATE TABLE scholarships (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(120) NOT NULL UNIQUE,
  description VARCHAR(500) NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  deadline DATE NOT NULL
) ENGINE=InnoDB;

CREATE TABLE scholarship_applications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  scholarship_id INT NOT NULL,
  student_id INT NOT NULL,
  statement VARCHAR(1500) NOT NULL,
  status ENUM('pending','recommended','approved','rejected') NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (scholarship_id, student_id),
  FOREIGN KEY (scholarship_id) REFERENCES scholarships(id),
  FOREIGN KEY (student_id) REFERENCES students(user_id)
) ENGINE=InnoDB;

CREATE TABLE notices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  audience ENUM('everyone','students','teachers') NOT NULL DEFAULT 'everyone',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  message VARCHAR(300) NOT NULL,
  link VARCHAR(120),
  read_at DATETIME,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX (user_id, read_at),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE audit_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT,
  action VARCHAR(300) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;
