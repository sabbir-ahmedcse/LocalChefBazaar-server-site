const express = require('express');
const app = express();
require('dotenv').config();
const cors = require('cors');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const multer = require('multer');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');

const port = process.env.PORT || 3000;

// Firebase Admin SDK setup
const admin = require("firebase-admin");


const decoded = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8')
const serviceAccount = JSON.parse(decoded);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

/* ---------------- Middleware ---------------- */
// app.use(cors({
//   origin: ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175'],
//   credentials: true
// }));




app.use(cors({
  origin: [
    'http://localhost:5173',
    'http://localhost:5174',
    'http://localhost:5175',
    'https://localchefbazaar-f8bdd.web.app'  // ✅ এই লাইন যোগ করুন
  ],
  credentials: true
}));




app.use(express.json());
app.use(cookieParser());

/* ---------------- Multer (file upload) ---------------- */
const upload = multer({ storage: multer.memoryStorage() });

/* ---------------- MongoDB Connection ---------------- */
const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.o7qrlxd.mongodb.net/LocalChef_Bazaar?retryWrites=true&w=majority&appName=Cluster0`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

// Collections will be defined after connection
let userCollection, mealsCollection, favoritesCollection, ordersCollection, reviewsCollection, requestsCollection;

/* ---------------- JWT Middleware ---------------- */
const verifyToken = (req, res, next) => {
  const token = req.cookies?.token;
  if (!token) return res.status(401).json({ message: 'Unauthorized - No token' });

  jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
    if (err) return res.status(403).json({ message: 'Forbidden - Invalid token' });
    req.user = decoded;
    next();
  });
};

const verifyAdmin = async (req, res, next) => {
  if (!req.user?.email) return res.status(401).json({ message: "Unauthorized" });

  try {
    const user = await userCollection.findOne({ email: req.user.email });
    if (user?.role !== "admin") {
      return res.status(403).json({ message: "Forbidden - Admin only" });
    }
    next();
  } catch (error) {
    res.status(500).json({ message: "Server error checking admin status" });
  }
};

/* ---------------- Database Connection and Routes ---------------- */
async function run() {
  try {
    await client.connect();
    console.log('✅ MongoDB Connected Successfully');

    const database = client.db('LocalChef_Bazaar');

    // Initialize collections
    userCollection = database.collection('users');
    mealsCollection = database.collection('meals');
    favoritesCollection = database.collection('favorites');
    ordersCollection = database.collection('orders');
    reviewsCollection = database.collection('reviews');
    requestsCollection = database.collection('requests');

    /* ---------------- Root Endpoint ---------------- */
    app.get('/', (req, res) => {
      res.json({
        message: 'LocalChefBazaar Server Running',
        status: 'active',
        timestamp: new Date().toISOString()
      });
    });

    /* ---------------- Authentication Routes ---------------- */
    app.post('/jwt', async (req, res) => {
      try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ message: 'Email required' });

        const user = await userCollection.findOne({ email });
        const role = user?.role || "user";

        const token = jwt.sign({ email, role }, process.env.JWT_SECRET, { expiresIn: '7d' });

        res.cookie('token', token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax'
        }).json({ success: true });
      } catch (error) {
        console.error('JWT Error:', error);
        res.status(500).json({ message: 'Failed to create token' });
      }
    });

    app.post('/logout', (req, res) => {
      res.clearCookie('token', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax'
      }).json({ success: true });
    });

    /* ---------------- User Routes ---------------- */
    // Create new user
    app.post('/users', async (req, res) => {
      try {
        const user = req.body;
        if (!user?.email) return res.status(400).json({ message: 'Email required' });

        const existingUser = await userCollection.findOne({ email: user.email });
        if (existingUser) return res.json({ message: 'User already exists', user: existingUser });

        const newUser = {
          ...user,
          role: 'user',
          status: 'active',
          createdAt: new Date(),
          updatedAt: new Date()
        };

        const result = await userCollection.insertOne(newUser);
        res.status(201).json({
          success: true,
          message: 'User created successfully',
          userId: result.insertedId
        });
      } catch (error) {
        console.error('Create User Error:', error);
        res.status(500).json({ message: 'Failed to create user' });
      }
    });

    // Get all users (Admin only)
    app.get('/users/all', verifyToken, verifyAdmin, async (req, res) => {
      try {
        const users = await userCollection.find().sort({ createdAt: -1 }).toArray();
        res.json(users);
      } catch (error) {
        console.error('Get Users Error:', error);
        res.status(500).json({ message: 'Failed to fetch users' });
      }
    });

    // Update user role (Admin only)
    app.patch('/users/role', verifyToken, verifyAdmin, async (req, res) => {
      try {
        const { userEmail, newRole } = req.body;
        if (!userEmail || !newRole) {
          return res.status(400).json({ message: 'Missing required fields' });
        }

        let updateDoc = { role: newRole, updatedAt: new Date() };

        if (newRole === "chef") {
          updateDoc.chefId = "chef-" + Math.floor(1000 + Math.random() * 9000);
        }

        const result = await userCollection.updateOne(
          { email: userEmail },
          { $set: updateDoc }
        );

        if (result.modifiedCount === 0) {
          return res.status(404).json({ message: 'User not found' });
        }

        res.json({
          success: true,
          message: `User role updated to ${newRole}`
        });
      } catch (error) {
        console.error('Update Role Error:', error);
        res.status(500).json({ message: 'Failed to update user role' });
      }
    });

    // Get user role and status
    app.get('/users/role', verifyToken, async (req, res) => {
      try {
        const email = req.query.email;
        if (!email) return res.status(400).json({ message: 'Email required' });

        if (req.user.email !== email) {
          return res.status(403).json({ message: "Forbidden" });
        }

        const user = await userCollection.findOne(
          { email },
          { projection: { role: 1, status: 1, chefId: 1, name: 1, email: 1 } }
        );

        if (!user) {
          return res.json({ role: "user", status: "active" });
        }

        res.json(user);
      } catch (error) {
        console.error('Get User Role Error:', error);
        res.status(500).json({ message: 'Failed to fetch user role' });
      }
    });

    // Update user status (Admin only)
    app.patch('/users/status', verifyToken, verifyAdmin, async (req, res) => {
      try {
        const { userEmail, newStatus } = req.body;

        if (!userEmail || !newStatus) {
          return res.status(400).json({ message: 'Missing required fields' });
        }

        const validStatuses = ['active', 'blocked'];
        if (!validStatuses.includes(newStatus)) {
          return res.status(400).json({ message: 'Invalid status' });
        }

        const result = await userCollection.updateOne(
          { email: userEmail },
          { $set: { status: newStatus, updatedAt: new Date() } }
        );

        if (result.modifiedCount === 0) {
          return res.status(404).json({ message: 'User not found' });
        }

        res.json({
          success: true,
          message: `User status updated to ${newStatus}`
        });
      } catch (error) {
        console.error('Update Status Error:', error);
        res.status(500).json({ message: 'Failed to update user status' });
      }
    });

    // Get users with search and filtering (Admin only)
    app.get('/users', verifyToken, verifyAdmin, async (req, res) => {
      try {
        const { searchText, role, status } = req.query;
        let query = {};

        if (searchText) {
          query.$or = [
            { email: { $regex: searchText, $options: 'i' } },
            { name: { $regex: searchText, $options: 'i' } }
          ];
        }

        if (role && role !== 'all') query.role = role;
        if (status && status !== 'all') query.status = status;

        const users = await userCollection
          .find(query)
          .sort({ createdAt: -1 })
          .toArray();

        res.json(users);
      } catch (error) {
        console.error('Search Users Error:', error);
        res.status(500).json({ message: 'Failed to search users' });
      }
    });

    /* ---------------- Request Routes ---------------- */
    // Create role change request
    app.post('/requests', verifyToken, async (req, res) => {
      try {
        const { requestType } = req.body;
        if (!requestType) return res.status(400).json({ message: 'Request type required' });

        const newRequest = {
          userName: req.user.name || req.user.email,
          userEmail: req.user.email,
          requestType,
          requestStatus: 'pending',
          requestTime: new Date(),
        };

        const result = await requestsCollection.insertOne(newRequest);
        res.status(201).json({
          success: true,
          message: 'Request submitted successfully',
          requestId: result.insertedId
        });
      } catch (error) {
        console.error('Create Request Error:', error);
        res.status(500).json({ message: 'Failed to submit request' });
      }
    });

    // Get all requests (Admin only)
    app.get('/requests', verifyToken, verifyAdmin, async (req, res) => {
      try {
        const requests = await requestsCollection
          .find()
          .sort({ requestTime: -1 })
          .toArray();

        res.json(requests);
      } catch (error) {
        console.error('Get Requests Error:', error);
        res.status(500).json({ message: 'Failed to fetch requests' });
      }
    });

    // Approve request (Admin only)
    app.patch('/requests/approve/:id', verifyToken, verifyAdmin, async (req, res) => {
      try {
        const requestId = req.params.id;
        const { requestType, userEmail } = req.body;

        if (!userEmail || !requestType) {
          return res.status(400).json({ message: 'Missing required fields' });
        }

        let updateData = {};
        if (requestType === 'chef') {
          const chefId = 'chef-' + Math.floor(1000 + Math.random() * 9000);
          updateData = { role: 'chef', chefId, updatedAt: new Date() };
        } else if (requestType === 'admin') {
          updateData = { role: 'admin', updatedAt: new Date() };
        }

        // Update user role
        const userUpdate = await userCollection.updateOne(
          { email: userEmail },
          { $set: updateData }
        );

        if (userUpdate.modifiedCount === 0) {
          return res.status(404).json({ message: 'User not found' });
        }

        // Update request status
        await requestsCollection.updateOne(
          { _id: new ObjectId(requestId) },
          { $set: { requestStatus: 'approved', updatedAt: new Date() } }
        );

        res.json({
          success: true,
          message: 'Request approved successfully'
        });
      } catch (error) {
        console.error('Approve Request Error:', error);
        res.status(500).json({ message: 'Failed to approve request' });
      }
    });

    // Reject request (Admin only)
    app.patch('/requests/reject/:id', verifyToken, verifyAdmin, async (req, res) => {
      try {
        const requestId = req.params.id;

        const result = await requestsCollection.updateOne(
          { _id: new ObjectId(requestId) },
          { $set: { requestStatus: 'rejected', updatedAt: new Date() } }
        );

        if (result.modifiedCount === 0) {
          return res.status(404).json({ message: 'Request not found' });
        }

        res.json({
          success: true,
          message: 'Request rejected successfully'
        });
      } catch (error) {
        console.error('Reject Request Error:', error);
        res.status(500).json({ message: 'Failed to reject request' });
      }
    });

    /* ---------------- Meal Routes ---------------- */
    // Create new meal
    app.post('/meals', upload.single('foodImage'), async (req, res) => {
      try {
        const meal = {
          foodName: req.body.foodName,
          chefName: req.body.chefName,
          foodImage: req.file?.originalname || req.body.foodImage || '',
          price: Number(req.body.price),
          rating: 0,
          ingredients: req.body.ingredients?.split(',').map(i => i.trim()) || [],
          estimatedDeliveryTime: req.body.estimatedDeliveryTime,
          chefExperience: req.body.chefExperience,
          chefId: req.body.chefId,
          userEmail: req.body.userEmail,
          createdAt: new Date(),
        };

        const result = await mealsCollection.insertOne(meal);
        res.status(201).json({
          success: true,
          message: 'Meal created successfully',
          mealId: result.insertedId
        });
      } catch (error) {
        console.error('Create Meal Error:', error);
        res.status(500).json({ message: 'Failed to create meal' });
      }
    });

    // Get all meals with pagination
    app.get('/meals', async (req, res) => {
      try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const sortOrder = req.query.sort === 'desc' ? -1 : 1;
        const skip = (page - 1) * limit;

        const totalMeals = await mealsCollection.countDocuments();
        const meals = await mealsCollection
          .find()
          .sort({ price: sortOrder })
          .skip(skip)
          .limit(limit)
          .toArray();

        res.json({
          meals,
          totalMeals,
          totalPages: Math.ceil(totalMeals / limit),
          currentPage: page,
          limit
        });
      } catch (error) {
        console.error('Get Meals Error:', error);
        res.status(500).json({ message: 'Failed to fetch meals' });
      }
    });

    // Get single meal by ID
    app.get('/meals/:id', async (req, res) => {
      try {
        const mealId = req.params.id;
        if (!ObjectId.isValid(mealId)) {
          return res.status(400).json({ message: 'Invalid meal ID' });
        }

        const meal = await mealsCollection.findOne({ _id: new ObjectId(mealId) });
        if (!meal) return res.status(404).json({ message: 'Meal not found' });

        res.json(meal);
      } catch (error) {
        console.error('Get Meal Error:', error);
        res.status(500).json({ message: 'Failed to fetch meal' });
      }
    });

    // Get meals by chef email
    app.get('/meals/chef/:email', async (req, res) => {
      try {
        const { email } = req.params;
        const meals = await mealsCollection
          .find({ userEmail: email })
          .sort({ createdAt: -1 })
          .toArray();

        res.json(meals);
      } catch (error) {
        console.error('Get Chef Meals Error:', error);
        res.status(500).json({ message: 'Failed to fetch chef meals' });
      }
    });

    /* ---------------- Favorite Routes ---------------- */
    // Add to favorites
    app.post('/favorites', async (req, res) => {
      try {
        const { userEmail, mealId } = req.body;
        if (!userEmail || !mealId) {
          return res.status(400).json({ message: 'Missing required fields' });
        }

        const exists = await favoritesCollection.findOne({ userEmail, mealId });
        if (exists) return res.status(400).json({ message: 'Already in favorites' });

        const meal = await mealsCollection.findOne({ _id: new ObjectId(mealId) });
        if (!meal) return res.status(404).json({ message: 'Meal not found' });

        const favoriteData = {
          userEmail,
          mealId,
          mealName: meal.foodName,
          chefId: meal.chefId,
          chefName: meal.chefName,
          price: meal.price,
          addedTime: new Date(),
        };

        const result = await favoritesCollection.insertOne(favoriteData);
        res.status(201).json({
          success: true,
          message: 'Added to favorites',
          favoriteId: result.insertedId
        });
      } catch (error) {
        console.error('Add Favorite Error:', error);
        res.status(500).json({ message: 'Failed to add favorite' });
      }
    });

    // Get user favorites
    app.get('/favorites/:userEmail', async (req, res) => {
      try {
        const { userEmail } = req.params;
        const favorites = await favoritesCollection
          .find({ userEmail })
          .sort({ addedTime: -1 })
          .toArray();

        res.json(favorites);
      } catch (error) {
        console.error('Get Favorites Error:', error);
        res.status(500).json({ message: 'Failed to fetch favorites' });
      }
    });

    // Remove from favorites
    app.delete('/favorites/:id', async (req, res) => {
      try {
        const { id } = req.params;

        const result = await favoritesCollection.deleteOne({
          _id: new ObjectId(id)
        });

        if (result.deletedCount === 0) {
          return res.status(404).json({ message: 'Favorite not found' });
        }

        res.json({
          success: true,
          message: 'Removed from favorites'
        });
      } catch (error) {
        console.error('Remove Favorite Error:', error);
        res.status(500).json({ message: 'Failed to remove favorite' });
      }
    });

    /* ---------------- Review Routes ---------------- */
    // Get reviews for a meal
    app.get('/reviews', async (req, res) => {
      try {
        const { foodId } = req.query;
        const reviews = await reviewsCollection
          .find({ foodId })
          .sort({ date: -1 })
          .toArray();

        res.json(reviews);
      } catch (error) {
        console.error('Get Reviews Error:', error);
        res.status(500).json({ message: 'Failed to fetch reviews' });
      }
    });

    // Create review
    // তোমার server-এ এই endpoint টা এইভাবে থাকা উচিত:
    app.get('/reviews/user/:email', async (req, res) => {
      try {
        const { email } = req.params;
        const reviews = await reviewsCollection
          .find({ userEmail: email })  // ✅ userEmail field দিয়ে search করছে
          .sort({ createdAt: -1 })
          .toArray();

        res.json(reviews);
      } catch (error) {
        console.error('Get User Reviews Error:', error);
        res.status(500).json({ message: 'Failed to fetch user reviews' });
      }
    });
    app.post('/reviews', async (req, res) => {
      try {
        const review = {
          foodId: req.body.foodId,
          foodName: req.body.foodName,
          rating: Number(req.body.rating),
          comment: req.body.comment,
          userEmail: req.body.userEmail,
          createdAt: new Date(),
        };

        const result = await reviewsCollection.insertOne(review);
        res.status(201).json({
          success: true,
          message: 'Review submitted successfully',
          reviewId: result.insertedId
        });
      } catch (error) {
        console.error('Create Review Error:', error);
        res.status(500).json({ message: 'Failed to submit review' });
      }
    });

    // Get user reviews
    // app.get('/reviews/user/:email', async (req, res) => {
    //   try {
    //     const { email } = req.params;
    //     const reviews = await reviewsCollection
    //       .find({ userEmail: email })
    //       .sort({ createdAt: -1 })
    //       .toArray();

    //     res.json(reviews);
    //   } catch (error) {
    //     console.error('Get User Reviews Error:', error);
    //     res.status(500).json({ message: 'Failed to fetch user reviews' });
    //   }
    // });

    // Delete review
    app.delete('/reviews/:id', async (req, res) => {
      try {
        const { id } = req.params;

        const result = await reviewsCollection.deleteOne({
          _id: new ObjectId(id),
        });

        if (result.deletedCount === 0) {
          return res.status(404).json({ message: 'Review not found' });
        }

        res.json({
          success: true,
          message: 'Review deleted successfully'
        });
      } catch (error) {
        console.error('Delete Review Error:', error);
        res.status(500).json({ message: 'Failed to delete review' });
      }
    });

    /* ---------------- Order Routes ---------------- */
    // Create order
    app.post('/orders', async (req, res) => {
      try {
        const order = {
          userEmail: req.body.userEmail,
          mealId: req.body.mealId,
          mealName: req.body.mealName,
          price: Number(req.body.price),
          quantity: Number(req.body.quantity || 1),
          orderStatus: 'pending',
          orderTime: new Date(),
        };

        const result = await ordersCollection.insertOne(order);
        res.status(201).json({
          success: true,
          message: 'Order placed successfully',
          orderId: result.insertedId
        });
      } catch (error) {
        console.error('Create Order Error:', error);
        res.status(500).json({ message: 'Failed to place order' });
      }
    });

    // Get user orders
    app.get('/orders/user/:email', async (req, res) => {
      try {
        const { email } = req.params;

        const orders = await ordersCollection
          .find({ userEmail: email })
          .sort({ orderTime: -1 })
          .toArray();

        res.json(orders);
      } catch (error) {
        console.error('Get User Orders Error:', error);
        res.status(500).json({ message: 'Failed to fetch user orders' });
      }
    });

    // Get chef orders
    app.get('/orders/chef/:chefId', verifyToken, async (req, res) => {
      try {
        const chefId = req.params.chefId;

        const orders = await ordersCollection
          .find({ chefId })
          .sort({ orderTime: -1 })
          .toArray();

        res.json(orders);
      } catch (error) {
        console.error('Get Chef Orders Error:', error);
        res.status(500).json({ message: 'Failed to fetch chef orders' });
      }
    });

    // Update order status
    app.patch('/orders/accept/:id', verifyToken, async (req, res) => {
      try {
        await ordersCollection.updateOne(
          { _id: new ObjectId(req.params.id) },
          { $set: { orderStatus: 'accepted', updatedAt: new Date() } }
        );
        res.json({
          success: true,
          message: 'Order accepted successfully'
        });
      } catch (error) {
        console.error('Accept Order Error:', error);
        res.status(500).json({ message: 'Failed to accept order' });
      }
    });

    app.patch('/orders/cancel/:id', verifyToken, async (req, res) => {
      try {
        await ordersCollection.updateOne(
          { _id: new ObjectId(req.params.id) },
          { $set: { orderStatus: 'cancelled', updatedAt: new Date() } }
        );
        res.json({
          success: true,
          message: 'Order cancelled successfully'
        });
      } catch (error) {
        console.error('Cancel Order Error:', error);
        res.status(500).json({ message: 'Failed to cancel order' });
      }
    });

    app.patch('/orders/deliver/:id', verifyToken, async (req, res) => {
      try {
        await ordersCollection.updateOne(
          { _id: new ObjectId(req.params.id) },
          { $set: { orderStatus: 'delivered', updatedAt: new Date() } }
        );
        res.json({
          success: true,
          message: 'Order delivered successfully'
        });
      } catch (error) {
        console.error('Deliver Order Error:', error);
        res.status(500).json({ message: 'Failed to deliver order' });
      }
    });

    /* ---------------- Admin Statistics ---------------- */
    app.get('/admin/statistics', verifyToken, verifyAdmin, async (req, res) => {
      try {
        const totalUsers = await userCollection.countDocuments();
        const totalOrders = await ordersCollection.countDocuments();
        const deliveredOrders = await ordersCollection.countDocuments({ orderStatus: 'delivered' });
        const pendingOrders = await ordersCollection.countDocuments({ orderStatus: 'pending' });

        const payments = await ordersCollection.aggregate([
          { $match: { paymentStatus: 'paid' } },
          { $group: { _id: null, totalPayment: { $sum: "$price" } } }
        ]).toArray();

        const totalPaymentAmount = payments[0]?.totalPayment || 0;

        res.json({
          totalUsers,
          totalOrders,
          deliveredOrders,
          pendingOrders,
          totalPaymentAmount,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        console.error('Get Statistics Error:', error);
        res.status(500).json({ message: 'Failed to fetch statistics' });
      }
    });

    /* ---------------- Health Check ---------------- */
    app.get('/health', async (req, res) => {
      try {
        await client.db().admin().ping();
        res.json({
          status: 'healthy',
          database: 'connected',
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        res.status(500).json({
          status: 'unhealthy',
          database: 'disconnected',
          error: error.message,
          timestamp: new Date().toISOString()
        });
      }
    });

    console.log('✅ All routes initialized successfully');

  } catch (error) {
    console.error('❌ Database Connection Error:', error.message);
    process.exit(1);
  }
}

// Start the server
run().catch(console.error);

app.listen(port, () => {
  console.log(`✅ Server running on port ${port}`);
  console.log(`📡 MongoDB Connection: ${uri.split('@')[1]?.split('/')[0] || 'Connecting...'}`);
});