# The whole story

You start with one dictionary, and then you fix it thirteen times.

Redis has hundreds of commands. You could learn them all by heart and still have no idea how it works. So we'll do it the other way around: start with a tiny program that holds one dictionary, and keep asking what's going to go wrong next.

Something always does, and each time you add one part to deal with it. After thirteen rounds you're looking at the inside of a real server, and none of it is a mystery, because you were there when each part became necessary.

[Figure: Thirteen problems, thirteen fixes](https://jeyavardhan-l.github.io/creating-redis/story.html#story) Take your time with the Next button. Before each click, look at the picture and guess what's about to go wrong.

## Why this order

The first nine chapters are about answering clients. You connect the dictionary to the network, teach it new kinds of values, and let lots of clients use it at once without getting in each other's way.

The last four are about protecting what you've got, with a diary, a photograph, a second machine and a lock on the door. They all lean on something you do early on, in chapter 2, where you make every change go through a single place. Because of that, writing a change down or sending it to another server only takes a few lines later.

## What you can lose and what you can't

Look at the finished picture again. You could throw away everything on the left, meaning the connections, the buffers and the waiting clients. If the program restarts, the clients just connect again.

You can't do that with the store in the middle, and the parts on the right are only there to protect it. I find this a good question to start with whenever you design a system of your own: which part holds something that nobody could recreate?
