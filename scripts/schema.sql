CREATE TABLE IF NOT EXISTS railway (
  `Service:RDT-ID` INT PRIMARY KEY,
  `Service:Type` VARCHAR(20),
  `Service:Company` VARCHAR(20),
  `Service:Train number` INT,
  `Service:Completely cancelled` BOOLEAN
) ENGINE=InnoDB;
