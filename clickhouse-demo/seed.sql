-- Synthetic local analytics data. The image runs this script only when the
-- clickhouse_demo_data volume is first created.

CREATE USER IF NOT EXISTS demo_reader
  IDENTIFIED WITH sha256_password BY 'demo';
GRANT SELECT ON analytics.* TO demo_reader;

CREATE TABLE analytics.customers
(
  customer_id UInt32,
  customer_name String,
  email String,
  country LowCardinality(String),
  segment LowCardinality(String),
  joined_at Date
)
ENGINE = MergeTree
ORDER BY customer_id;

INSERT INTO analytics.customers
SELECT
  toUInt32(number + 1),
  concat('Customer ', toString(number + 1)),
  concat('customer', toString(number + 1), '@example.test'),
  arrayElement(['US', 'CA', 'GB', 'DE', 'FR', 'EE', 'AU', 'JP'], toUInt8(number % 8 + 1)),
  arrayElement(['Enterprise', 'SMB', 'Consumer'], toUInt8(number % 3 + 1)),
  toDate('2020-01-01') + toIntervalDay(toInt64(number % 2200))
FROM numbers(10000);

CREATE TABLE analytics.products
(
  product_id UInt32,
  product_name String,
  category LowCardinality(String),
  unit_price Decimal(10, 2),
  active UInt8
)
ENGINE = MergeTree
ORDER BY product_id;

INSERT INTO analytics.products
SELECT
  toUInt32(number + 1),
  concat('Product ', toString(number + 1)),
  arrayElement(
    ['Accessories', 'Audio', 'Computers', 'Furniture', 'Home', 'Outdoor', 'Phones', 'Wearables'],
    toUInt8(number % 8 + 1)
  ),
  toDecimal64(5 + toInt64(number % 195), 2),
  toUInt8(number % 9 != 0)
FROM numbers(1000);

CREATE TABLE analytics.sales
(
  sale_id UInt64,
  sold_at DateTime,
  customer_id UInt32,
  product_id UInt32,
  region LowCardinality(String),
  channel LowCardinality(String),
  status LowCardinality(String),
  quantity UInt8,
  unit_price Decimal(10, 2),
  total_amount Decimal(12, 2)
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(sold_at)
ORDER BY (sold_at, region, sale_id);

INSERT INTO analytics.sales
SELECT
  toUInt64(number + 1),
  toDateTime('2024-01-01 00:00:00') + toIntervalMinute(toInt64(number * 5)),
  toUInt32(number % 10000 + 1),
  toUInt32((number * 37) % 1000 + 1),
  arrayElement(['North', 'South', 'East', 'West', 'Central', 'International'], toUInt8(number % 6 + 1)),
  arrayElement(['Web', 'Mobile', 'Retail'], toUInt8(number % 3 + 1)),
  arrayElement(['completed', 'completed', 'completed', 'pending', 'refunded'], toUInt8(number % 5 + 1)),
  toUInt8(number % 5 + 1),
  toDecimal64(5 + toInt64(((number * 37) % 1000) % 195), 2),
  toDecimal64(
    (5 + toInt64(((number * 37) % 1000) % 195)) * (1 + toInt64(number % 5)),
    2
  )
FROM numbers(250000);
