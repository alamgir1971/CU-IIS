ALTER TABLE users MODIFY role ENUM('admin','teacher','student','officer') NOT NULL;

CREATE TABLE officers (
  user_id INT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  office ENUM('department','hall','exam','accounts') NOT NULL,
  -- A department officer works only in this department, a hall officer only in this hall.
  department_id INT,
  hall_id INT,
  CHECK ((office = 'department') = (department_id IS NOT NULL)),
  CHECK ((office = 'hall') = (hall_id IS NOT NULL)),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (department_id) REFERENCES departments(id),
  FOREIGN KEY (hall_id) REFERENCES halls(id)
) ENGINE=InnoDB;
