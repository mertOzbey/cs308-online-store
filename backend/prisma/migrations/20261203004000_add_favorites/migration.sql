CREATE TABLE "Favorite" (
    "customerId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "productId" INTEGER NOT NULL REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Favorite_pkey" PRIMARY KEY ("customerId", "productId")
);

CREATE INDEX "Favorite_productId_idx" ON "Favorite"("productId");
