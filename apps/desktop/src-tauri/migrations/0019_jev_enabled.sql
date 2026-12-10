ALTER TABLE jev_value_policy ADD COLUMN evaluation_enabled INTEGER CHECK(evaluation_enabled IN (0,1));
